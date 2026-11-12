"""康复训练（D-133，规则见 docs/rules/rehab.md）。

居民从方案库（rules.PROGRAMS）选一个方案开始练 → 每次照着动作要领练（页面计时、计数）→ 打卡记下做了哪些动作、练完疼几分 →
进度日历和完成率 →「给康复师看」生成一段文字摘要和一个只读链接（rules.SHARE_DAYS 天有效，随时可收回），康复师不用登录就能看。
练完疼到 rules.PAIN_STOP 分及以上的，页面提示先停练、联系康复师或医生。只记自己的，家人不能替着打卡。
"""

import secrets
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.rehab import RehabPlan, RehabSession, RehabShare
from ..rules import rehab as rules
from ..timeutil import cn_today, utcnow


def program(key: str) -> dict:
    found = rules.PROGRAMS.get(key)
    if found is None:
        raise HTTPException(404, "没有这个康复方案")
    return found


def pain_text(score: int) -> str:
    return next(name for top, name in rules.PAIN_LEVELS if score <= top)


def current(db: Session, me: Resident) -> RehabPlan | None:
    return db.scalars(
        select(RehabPlan)
        .where(RehabPlan.resident_id == me.id, RehabPlan.stopped_at.is_(None))
        .order_by(RehabPlan.id.desc())
    ).first()


def current_or_404(db: Session, me: Resident) -> RehabPlan:
    plan = current(db, me)
    if plan is None:
        raise HTTPException(404, "还没选康复方案，先选一个再开始练")
    return plan


def start(db: Session, me: Resident, key: str, note: str) -> RehabPlan:
    """开始一个方案；在练别的就先停掉（记录还在）。"""
    program(key)
    old = current(db, me)
    if old is not None:
        old.stopped_at = utcnow()
    plan = RehabPlan(resident_id=me.id, program=key, start_date=cn_today(), note=note.strip()[:200])
    db.add(plan)
    db.commit()
    return plan


def stop(db: Session, me: Resident) -> None:
    plan = current_or_404(db, me)
    plan.stopped_at = utcnow()
    db.commit()


def log(db: Session, me: Resident, done: list[dict], seconds: int, pain: int, note: str) -> RehabSession:
    """打卡一次。done 每项 key、sets（做了几组）；方案里没有的动作、组数超了的不收。"""
    plan = current_or_404(db, me)
    exercises = {e["key"]: e for e in program(plan.program)["exercises"]}
    if not 0 <= pain <= rules.PAIN_MAX:
        raise HTTPException(400, f"疼痛评分在 0～{rules.PAIN_MAX} 分之间")
    if not done:
        raise HTTPException(400, "至少做一个动作再打卡")
    rows, seen = [], set()
    for d in done:
        key, sets = d.get("key"), d.get("sets")
        if key not in exercises or key in seen:
            raise HTTPException(400, "动作和方案对不上，请刷新再试")
        if not isinstance(sets, int) or not 1 <= sets <= exercises[key]["sets"]:
            raise HTTPException(400, f"「{exercises[key]['name']}」做 1～{exercises[key]['sets']} 组")
        seen.add(key)
        rows.append({"key": key, "sets": sets, "done": sets >= exercises[key]["sets"]})
    complete = len(rows) == len(exercises) and all(r["done"] for r in rows)
    row = RehabSession(
        plan_id=plan.id,
        resident_id=me.id,
        day=cn_today(),
        exercises=rows,
        complete=complete,
        seconds=max(0, min(seconds, 3 * 3600)),
        pain=pain,
        note=note.strip()[:200],
    )
    db.add(row)
    db.commit()
    return row


def sessions(db: Session, plan: RehabPlan, since: date | None = None) -> list[RehabSession]:
    q = select(RehabSession).where(RehabSession.plan_id == plan.id)
    if since is not None:
        q = q.where(RehabSession.day >= since)
    return list(db.scalars(q.order_by(RehabSession.day, RehabSession.id)))


def progress(db: Session, plan: RehabPlan, today: date | None = None) -> dict:
    """进度：最近 rules.CALENDAR_DAYS 天每天练没练、练全没有、疼几分；开始以来的完成率、连着练了几天、平均疼痛。"""
    today = today or cn_today()
    p = program(plan.program)
    all_rows = sessions(db, plan)
    by_day: dict[date, list[RehabSession]] = {}
    for r in all_rows:
        by_day.setdefault(r.day, []).append(r)
    elapsed = (today - plan.start_date).days + 1
    expected = max(1, round(elapsed * p["days_per_week"] / 7))
    done_days = len(by_day)
    streak, day = 0, today
    if day not in by_day:
        day -= timedelta(days=1)  # 今天还没练不算断
    while day in by_day:
        streak += 1
        day -= timedelta(days=1)
    calendar = []
    for back in range(rules.CALENDAR_DAYS - 1, -1, -1):
        d = today - timedelta(days=back)
        rows = by_day.get(d, [])
        calendar.append(
            {
                "date": d.isoformat(),
                "before_start": d < plan.start_date,
                "done": bool(rows),
                "complete": any(r.complete for r in rows),
                "pain": max((r.pain for r in rows), default=None),
            }
        )
    pains = [r.pain for r in all_rows]
    last = all_rows[-1] if all_rows else None
    return {
        "day_no": elapsed,
        "total_days": p["weeks"] * 7,
        "expected_days": expected,
        "done_days": done_days,
        "rate": min(100, round(done_days * 100 / expected)),
        "streak": streak,
        "sessions": len(all_rows),
        "minutes": round(sum(r.seconds for r in all_rows) / 60),
        "pain_avg": round(sum(pains) / len(pains), 1) if pains else None,
        "pain_last": last.pain if last else None,
        "pain_stop": bool(last and last.pain >= rules.PAIN_STOP),
        "done_today": today in by_day,
        "calendar": calendar,
    }


# ---- 给康复师看 ----


def summary(db: Session, me: Resident, plan: RehabPlan) -> str:
    """一段能直接转发的文字：方案、开始多久、完成率、最近疼痛、每个动作练得怎样。"""
    p = program(plan.program)
    pr = progress(db, plan)
    since = cn_today() - timedelta(days=rules.SHARE_RECENT_DAYS - 1)
    recent = sessions(db, plan, since)
    counts = {e["key"]: 0 for e in p["exercises"]}
    for r in recent:
        for d in r.exercises:
            if d["done"] and d["key"] in counts:
                counts[d["key"]] += 1
    pains = [str(r.pain) for r in recent[-7:]]
    lines = [
        f"{me.name}的康复训练记录（{cn_today().isoformat()}）",
        f"方案：{p['name']}（{p['for']}），{plan.start_date.isoformat()} 开始，第 {pr['day_no']} 天",
        f"完成率：{pr['rate']}%（应练 {pr['expected_days']} 天，练了 {pr['done_days']} 天），连续 {pr['streak']} 天，共 {pr['minutes']} 分钟",
        f"最近疼痛评分（0～10）：{'、'.join(pains) if pains else '还没有记录'}"
        + (f"，平均 {pr['pain_avg']} 分" if pr["pain_avg"] is not None else ""),
        f"最近 {rules.SHARE_RECENT_DAYS} 天各动作做完的次数：",
        *[f"  · {e['name']}（{e['sets']}组×{e['reps']}次）：{counts[e['key']]} 次" for e in p["exercises"]],
    ]
    if plan.note:
        lines.append(f"情况说明：{plan.note}")
    notes = [f"{r.day.isoformat()} {r.note}" for r in recent if r.note][-3:]
    if notes:
        lines.append("居民留言：" + "；".join(notes))
    return "\n".join(lines)


def share(db: Session, me: Resident) -> RehabShare:
    plan = current_or_404(db, me)
    row = RehabShare(
        plan_id=plan.id, token=secrets.token_urlsafe(18), expires_at=utcnow() + timedelta(days=rules.SHARE_DAYS)
    )
    db.add(row)
    db.commit()
    return row


def revoke(db: Session, me: Resident, share_id: int) -> None:
    row = db.get(RehabShare, share_id)
    plan = db.get(RehabPlan, row.plan_id) if row else None
    if row is None or plan.resident_id != me.id:
        raise HTTPException(404, "没有这个分享")
    row.revoked_at = utcnow()
    db.commit()


def shares(db: Session, plan: RehabPlan) -> list[RehabShare]:
    now = utcnow()
    return list(
        db.scalars(
            select(RehabShare)
            .where(RehabShare.plan_id == plan.id, RehabShare.revoked_at.is_(None), RehabShare.expires_at > now)
            .order_by(RehabShare.id.desc())
        )
    )


def shared(db: Session, token: str) -> tuple[RehabPlan, Resident]:
    """康复师打开分享链接：过期、收回的和不存在一样 404。"""
    row = db.scalar(select(RehabShare).where(RehabShare.token == token))
    if row is None or row.revoked_at is not None or row.expires_at <= utcnow():
        raise HTTPException(404, "这个链接已过期或已收回，请让居民重新分享")
    plan = db.get(RehabPlan, row.plan_id)
    return plan, db.get(Resident, plan.resident_id)
