"""用户运营 · 推广渠道、用户增长。查之前先跑 run_tick（补模拟到昨天）。"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import growth, market, qualify, rules
from ..db import get_db
from ..deps import audit, module
from ..models import ChannelCode, ChannelDay, Community, Membership, Provider, Resident, User
from ..timeutil import cn_date, cn_today, iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/growth", tags=["growth"])


def code_out(c: ChannelCode) -> dict:
    return {
        "id": c.id,
        "code": c.code,
        "kind": c.kind,
        "kind_name": rules.CHANNEL_KINDS[c.kind]["name"],
        "online": rules.CHANNEL_KINDS[c.kind]["online"],
        "community_id": c.community_id,
        "community": c.community.name,
        "owner": c.owner,
        "payee_kind": c.payee_kind,
        "payee": c.payee,
        "cost": c.cost,
        "status": c.status,
        "note": c.note,
        "created_at": iso(c.created_at),
        "paused_at": iso(c.paused_at),
    }


def resident_out(r: Resident, today: date, level: str = "normal") -> dict:
    return {
        "id": r.id,
        "no": r.no,
        "name": r.name,
        "phone": r.phone,
        "community": r.community.name,
        "community_id": r.community_id,
        "house": r.house,
        "age": growth.age(r, today),
        "channel": r.channel.code if r.channel else None,
        "channel_kind": rules.CHANNEL_KINDS[r.channel.kind]["name"] if r.channel else "自然注册",
        "from_hub": r.hub_id is not None,  # 居民端的真实居民（D-212），不是演示数据
        "suspect": r.suspect,
        "stage": growth.stage_of(r, level in rules.PAID_LEVELS),
        "level": level,
        "registered_at": iso(r.registered_at),
        "verified_at": iso(r.verified_at),
        "bound_at": iso(r.bound_at),
        "first_use_at": iso(r.first_use_at),
        "first_order_at": iso(r.first_order_at),
        "last_active": r.last_active.isoformat() if r.last_active else None,
        "valid": growth.valid_signup(r),
        "rewarded": growth.rewarded(r),
    }


@router.get("/options")
def options(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    comms = list(db.scalars(select(Community).where(Community.active).order_by(Community.id)))
    provs = [p for p in db.scalars(select(Provider).order_by(Provider.id)) if qualify.onboarded(p)]
    return {
        "kinds": rules.CHANNEL_KINDS,
        "payee_kinds": rules.PAYEE_KINDS,
        "kind_payee": rules.CHANNEL_KIND_PAYEE,
        "status": rules.CHANNEL_STATUS,
        "funnel": rules.FUNNEL,
        "reward": rules.CHANNEL_REWARD,
        "window_days": rules.CHANNEL_WINDOW_DAYS,
        "verify_days": rules.VERIFY_DAYS,
        "fraud_max": rules.FRAUD_DEVICE_MAX,
        "communities": [{"id": c.id, "name": c.name, "households": c.households} for c in comms],
        "providers": [{"id": p.id, "name": p.short, "communities": sorted(qualify.coverage(p))} for p in provs],
    }


# ---------------- 渠道码 ----------------


@router.get("/channels")
def channels(days: int = 30, _: User = Depends(module("users")), db: Session = Depends(get_db)):
    """渠道码列表：近 days 天的扫码、注册、有效、首单、奖励、获客成本"""
    run_tick(db)
    end = cn_today() - timedelta(days=1)
    start = end - timedelta(days=days - 1)
    rows = []
    for c in db.scalars(select(ChannelCode).order_by(ChannelCode.community_id, ChannelCode.id)):
        total = growth.code_stats(db, c, cn_date(c.created_at), end)
        rows.append(
            {**code_out(c), "stats": growth.code_stats(db, c, start, end), "all": total, "cac": growth.cac(c, total)}
        )
    return {"start": start.isoformat(), "end": end.isoformat(), "rows": rows}


@router.get("/channels/{cid}")
def channel_detail(cid: int, _: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    c = db.get(ChannelCode, cid)
    if not c:
        raise HTTPException(404, "没有这张渠道码")
    end = cn_today() - timedelta(days=1)
    first = cn_date(c.created_at)
    scans = {d.day: d.scans for d in db.scalars(select(ChannelDay).where(ChannelDay.code_id == c.id))}
    regs = list(db.scalars(select(Resident).where(Resident.channel_id == c.id).order_by(Resident.id.desc())))
    by_day: dict[date, int] = {}
    for r in regs:
        by_day[cn_date(r.registered_at)] = by_day.get(cn_date(r.registered_at), 0) + 1
    daily = []
    for k in range(13, -1, -1):
        d = end - timedelta(days=k)
        daily.append({"day": d.isoformat(), "scans": scans.get(d, 0), "signups": by_day.get(d, 0)})
    today = cn_today()
    total = growth.code_stats(db, c, first, end)
    return {
        **code_out(c),
        "stats_30": growth.code_stats(db, c, end - timedelta(days=29), end),
        "stats_all": total,
        "cac": growth.cac(c, total),
        "daily": daily,
        "residents": [resident_out(r, today) for r in regs[:30]],
        "events": events(db, "channel", c.id),
    }


class CodeIn(BaseModel):
    kind: str
    community_id: int
    owner: str = Field(min_length=1, max_length=40)
    cost: float = Field(0, ge=0)
    note: str = Field("", max_length=120)
    provider_id: int | None = None


@router.post("/channels")
def create_code(body: CodeIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)):
    c = growth.create_code(
        db, body.kind, body.community_id, body.owner, body.cost, body.note, user.name, utcnow(), body.provider_id
    )
    audit(db, user, "users", "新建渠道码", c.code, f"{rules.CHANNEL_KINDS[c.kind]['name']} · {c.payee or '平台自有'}")
    db.commit()
    return {"id": c.id, "code": c.code}


class CodeAct(BaseModel):
    reason: str = Field("", max_length=120)
    amount: float = 0


@router.post("/channels/{cid}/{act}")
def code_act(
    cid: int, act: str, body: CodeAct, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)
):
    c = db.get(ChannelCode, cid)
    if not c:
        raise HTTPException(404, "没有这张渠道码")
    now = utcnow()
    if act == "pause":
        growth.pause(db, c, body.reason, user.name, now)
    elif act == "resume":
        growth.resume(db, c, user.name, now)
    elif act == "cost":
        growth.add_cost(db, c, body.amount, body.reason, user.name, now)
    else:
        raise HTTPException(404, "没有这个操作")
    audit(
        db,
        user,
        "users",
        {"pause": "停用渠道码", "resume": "启用渠道码", "cost": "记渠道投入"}[act],
        c.code,
        body.reason,
    )
    db.commit()
    return {"ok": True}


# ---------------- 用户增长 ----------------


@router.get("/overview")
def overview(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    """增长漏斗、近 30 天新增与活跃、每周注册的留存、各小区渗透率"""
    run_tick(db)
    today = cn_today()
    end = today - timedelta(days=1)
    rs = [r for r in db.scalars(select(Resident)) if not r.suspect]
    paid: dict[int, str] = {}  # 付费会员等级（银卡 / 金卡）
    elder: set[int] = set()
    for m in db.scalars(select(Membership).where(Membership.start_on <= today, Membership.end_on >= today)):
        if m.level == "elder":
            elder.add(m.resident_id)
        else:
            paid[m.resident_id] = m.level
    levels = {"silver": 0, "gold": 0, "elder": len(elder)}
    for lv in paid.values():
        levels[lv] += 1
    paid_ids = set(paid)

    def funnel(rows: list[Resident]) -> list[dict]:
        out = [
            ("register", len(rows)),
            ("verify", sum(1 for r in rows if r.verified_at)),
            ("bind", sum(1 for r in rows if r.bound_at)),
            ("use", sum(1 for r in rows if r.first_use_at)),
            ("order", sum(1 for r in rows if r.first_order_at)),
            ("member", sum(1 for r in rows if r.id in paid_ids)),
        ]
        return [{"key": k, "name": rules.FUNNEL[k], "count": n} for k, n in out]

    recent = [r for r in rs if cn_date(r.registered_at) > today - timedelta(days=30)]
    daily = []
    for k in range(29, -1, -1):
        d = end - timedelta(days=k)
        n = growth.dnum(d)
        daily.append(
            {
                "day": d.isoformat(),
                "new": sum(1 for r in rs if cn_date(r.registered_at) == d),
                "active": sum(1 for r in rs if n in r.active),
            }
        )
    # 每周注册的留存：第 k 周还打开过的比例（周一为一周开始）
    monday = end - timedelta(days=end.weekday())
    cohorts = []
    for w in range(rules.COHORT_WEEKS, 0, -1):
        ws = monday - timedelta(weeks=w)
        group = [r for r in rs if ws <= cn_date(r.registered_at) < ws + timedelta(weeks=1)]
        keep = []
        for k in range(1, w + 1):
            a, b = ws + timedelta(weeks=k), ws + timedelta(weeks=k, days=6)
            if b > end:
                break
            keep.append(round(sum(growth.active_between(r, a, b) for r in group) / len(group), 3) if group else None)
        cohorts.append({"week": ws.isoformat(), "size": len(group), "keep": keep})
    mau_from = end - timedelta(days=rules.ACTIVE_DAYS - 1)
    comms = []
    for c in db.scalars(select(Community).where(Community.active).order_by(Community.id)):
        mine = [r for r in rs if r.community_id == c.id]
        comms.append(
            {
                "id": c.id,
                "name": c.name,
                "households": c.households,
                "registered": len(mine),
                "bound": sum(1 for r in mine if r.bound_at),
                "mau": sum(1 for r in mine if growth.active_between(r, mau_from, end)),
                "paid": sum(1 for r in mine if r.id in paid_ids),
                "elder": sum(1 for r in mine if r.id in elder),
            }
        )
    return {
        "funnel_all": funnel(rs),
        "funnel_30": funnel(recent),
        "daily": daily,
        "cohorts": cohorts,
        "communities": comms,
        "mau": sum(1 for r in rs if growth.active_between(r, mau_from, end)),
        "dormant": sum(1 for r in rs if r.bound_at and not growth.active_between(r, mau_from, end)),
        "levels": levels,
        "total": len(rs),
        "hub": sum(1 for r in rs if r.hub_id is not None),  # 其中居民端的真实居民（D-212）
    }


@router.get("/residents")
def residents(
    q: str = "",
    community_id: int | None = None,
    stage: str = "",
    _: User = Depends(module("users")),
    db: Session = Depends(get_db),
):
    """居民账户查询（最多 50 条）"""
    today = cn_today()
    stmt = select(Resident).order_by(Resident.id.desc())
    if q.strip():
        k = f"%{q.strip()}%"
        stmt = stmt.where(Resident.name.like(k) | Resident.no.like(k) | Resident.house.like(k))
    if community_id:
        stmt = stmt.where(Resident.community_id == community_id)
    out = []
    for r in db.scalars(stmt):
        lv = market.level_of(db, r.id, today)
        row = resident_out(r, today, lv)
        if stage and row["stage"] != stage:
            continue
        out.append(row)
        if len(out) >= 50:
            break
    return out


def summary(db: Session) -> dict:
    """全局看板用：注册居民、月活、本月新增"""
    end = cn_today() - timedelta(days=1)
    a, b = growth.dnum(end - timedelta(days=rules.ACTIVE_DAYS - 1)), growth.dnum(end)
    month = cn_today().replace(day=1)
    rows = db.execute(select(Resident.active, Resident.registered_at).where(Resident.suspect == "")).all()
    return {
        "total": len(rows),
        "mau": sum(1 for r in rows if any(a <= x <= b for x in r.active)),
        "new_month": sum(1 for r in rows if cn_date(r.registered_at) >= month),
    }
