"""居民积分。按居民串行修改余额；模型调用期间不持有数据库锁。"""

import calendar
import re
from contextlib import contextmanager
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select, update

from ..ai.meter import resident_usage
from ..db import SessionLocal
from ..errors import Fail
from ..models.houses import Resident
from ..models.resident_points import PointEntry as Entry
from ..rules.resident_points import FREE_MONTH, PRICES
from ..timeutil import cn_day_start, cn_today, iso, utcnow


def lock(db, uid):
    if db.get_bind().dialect.name == "sqlite":
        # SQLite 忽略 FOR UPDATE。先启动写事务，避免两个请求同时读取旧余额。
        db.execute(update(Entry).where(Entry.id == -1).values(remaining=0))
    db.execute(select(Resident.id).where(Resident.id == uid).with_for_update()).one()


def find(db, uid, ref):
    return db.scalar(select(Entry).filter_by(resident_id=uid, ref=ref))


def grant(db, uid, ref, title, kind, points, expires=None, data=None):
    row = Entry(
        resident_id=uid,
        ref=ref,
        title=title,
        kind=kind,
        amount=points * 1000,
        remaining=points * 1000,
        expires=expires,
        data=data or {},
    )
    db.add(row)
    db.flush()
    return row


def month_after(start, n):
    local = start + timedelta(hours=8)
    year, month = divmod(local.year * 12 + local.month - 1 + n, 12)
    return local.replace(
        year=year, month=month + 1, day=min(local.day, calendar.monthrange(year, month + 1)[1])
    ) - timedelta(hours=8)


def settle(db, row, actual, usage=None):
    if row.kind != "hold":
        raise HTTPException(409, "本次预留已释放，请查看积分明细")
    due = max(0, min(-row.amount, actual))
    used = due
    for bid, n in row.data["lots"]:
        take = min(used, n)
        db.get(Entry, bid).remaining += n - take
        used -= take
    row.kind = "consume" if due else "released"
    row.amount = -due
    row.data = {**row.data, "tokens": usage}
    db.flush()


def refresh(db, uid):
    lock(db, uid)
    now = utcnow()
    entries = select(Entry).where(Entry.resident_id == uid)
    for row in db.scalars(
        entries.where(Entry.kind == "hold", Entry.job.is_(None), Entry.created <= now - timedelta(minutes=10))
    ):
        settle(db, row, 0)
    for row in db.scalars(entries.where(Entry.remaining > 0, Entry.expires <= now)):
        # 跨月释放的预留也必须按原批次到期。
        db.add(
            Entry(
                resident_id=uid,
                ref=f"expire:{row.id}:{now.isoformat()}",
                title=row.title + "到期",
                kind="expire",
                amount=-row.remaining,
            )
        )
        row.remaining = 0
    db.flush()
    plan = db.scalar(entries.where(Entry.kind == "plan", Entry.expires > now).order_by(Entry.id.desc()))
    day = cn_today(now)
    free = f"free:{day:%Y%m}"
    if plan:
        index = max(i for i in range(plan.data["months"]) if month_after(plan.created, i) <= now)
        key = f"member:{plan.id}:{index}"
        if not find(db, uid, key):
            prior = find(db, uid, free)
            amount = plan.data["points"]
            if prior and not index:
                prior.expires = month_after(plan.created, 1)
                amount -= FREE_MONTH
            grant(db, uid, key, plan.title + "月度额度", "member", amount, month_after(plan.created, index + 1))
    elif not find(db, uid, free):
        end = cn_day_start((day.replace(day=28) + timedelta(days=4)).replace(day=1))
        grant(db, uid, free, "每月免费额度", "free", FREE_MONTH, end)
    return plan


def lots(db, uid):
    return list(
        db.scalars(
            select(Entry)
            .where(Entry.resident_id == uid, Entry.remaining > 0)
            .order_by(Entry.expires.asc().nulls_last(), Entry.id)
        )
    )


def reserve(request, uid, action):
    with SessionLocal.begin() as db:
        return reserve_in_db(db, request, uid, action).id


def reserve_in_db(db, request, uid, action):
    title, price = PRICES[action]
    refresh(db, uid)
    batches = lots(db, uid)
    available = sum(b.remaining for b in batches)
    key = request.headers.get("X-Points-Key", "")
    if not re.fullmatch(r"[A-Za-z0-9-]{16,64}", key) or request.headers.get("X-Points-Quote") != f"{action}:{price}":
        text = (
            f"{title}最多使用 {price} 积分，按实际 Token 结算"
            if action in {"translate", "chat"}
            else f"{title}将使用 {price} 积分"
        )
        raise Fail(
            428,
            text,
            code="points_confirm",
            details={
                "quote": f"{action}:{price}",
                "balance": available / 1000,
                "title": title,
                "price": price,
                "metered": action in {"translate", "chat"},
            },
        )
    if find(db, uid, "ai:" + key):
        raise HTTPException(409, "这次请求已经处理，请查看积分明细，不要重复提交")
    need = price * 1000
    if available < need:
        raise Fail(402, f"积分不足，需要 {price} 分，可用 {available / 1000:g} 分。请到我的积分查看", code="points_low")
    allocations = []
    for batch in batches:
        n = min(need, batch.remaining)
        batch.remaining -= n
        allocations.append([batch.id, n])
        need -= n
        if not need:
            break
    row = Entry(
        resident_id=uid,
        ref="ai:" + key,
        kind="hold",
        title=title,
        amount=-price * 1000,
        data={"lots": allocations, "action": action},
    )
    db.add(row)
    db.flush()
    return row


def finish_job(db, job, ok):
    row = db.scalar(select(Entry).where(Entry.job == job).with_for_update())
    if row and row.kind == "hold":
        lock(db, row.resident_id)
        row.data = {**row.data, "job": job}
        row.job = None
        settle(db, row, -row.amount if ok else 0)


@contextmanager
def charge(request, response, me, action, enabled=True):
    if not enabled:
        yield {}
        return
    uid = me.id
    rid = reserve(request, uid, action)
    usage = [0, 0]
    token = resident_usage.set(usage)
    state = {}
    success = False
    try:
        yield state
        success = not state.get("skip")
    finally:
        resident_usage.reset(token)
        with SessionLocal.begin() as db:
            lock(db, uid)
            row = db.get(Entry, rid)
            usage = state.get("counts", usage)
            amount = usage[0] + 4 * usage[1] if action in {"translate", "chat"} else -row.amount
            settle(db, row, amount if success else 0, usage if success and any(usage) else None)
            response.headers["X-Points-Spent"] = str(-row.amount / 1000)
            response.headers["X-Points-Balance"] = str(sum(b.remaining for b in lots(db, uid)) / 1000)


def public(row):
    return {
        "id": row.id,
        "kind": row.kind,
        "title": row.title,
        "amount": row.amount / 1000,
        "remaining": row.remaining / 1000,
        "expires": iso(row.expires),
        "created": iso(row.created),
        "tokens": row.data.get("tokens"),
        "job": row.job or row.data.get("job"),
    }
