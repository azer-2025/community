"""满意度与回访。

- 评价来源：服务单评价（居民自己评的；72 小时没评系统默认好评的不算）、AI 对话评价、活动评价、每月 NPS 调研；
  客服这条线直接用工单办结时的回访满意度。按业务线汇总，低分按评价文字归类原因。
- 3 星及以下 24 小时内回访：≤2 星的服务差评已自动转了客服投诉，回访直接挂那张工单，工单办结就关；
  其他的客服打电话：解释清楚关闭 / 问题属实转客服工单 / 3 次没接通关闭。
- NPS：每月 1 日向近 30 天活跃的居民抽 20% 推送（90 天内推过的不推），7 天内有效；留了意见的贬损者也回访。

评价、作答发生在居民端，按天模拟（simulate_day）；回访是客服的活，演示数据里回放一部分，其余留在待回访。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import care, growth, rules
from .fulfil import FlowError, log
from .models import Agent, DailyStat, Resident, Revisit, ServiceOrder, Survey, Ticket
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start

CAT_LINE = {c: k for k, v in rules.SAT_LINES.items() for c in v["categories"]}


def line_of(source: str, category: str = "") -> str:
    if source == "ai":
        return "ai"
    if source == "event":
        return "event"
    return CAT_LINE.get(category, "life")


def reason_of(comment: str) -> str:
    for reason, words in rules.SAT_REASONS.items():
        if any(w in comment for w in words):
            return reason
    return "其他"


def _revisit_no(db: Session, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count(Revisit.id)).where(Revisit.no.like(f"HF-{day}-%"))) or 0
    return f"HF-{day}-{n + 1:03d}"


def record(
    db: Session,
    source: str,
    ref_id: int | None,
    resident: Resident | None,
    score: int,
    comment: str,
    at: datetime,
    *,
    community_id: int | None = None,
    category: str = "",
    ticket: Ticket | None = None,
) -> Survey:
    """记一条评价；3 星及以下生成回访（已经有客服工单的直接挂上去）"""
    s = Survey(
        source=source,
        ref_id=ref_id,
        line=line_of(source, category),
        resident_id=resident.id if resident else None,
        community_id=community_id or resident.community_id,
        score=score,
        comment=comment[:200],
        reason=reason_of(comment) if score <= rules.SAT_LOW else "",
        sent_at=at,
        answered_at=at,
    )
    db.add(s)
    db.flush()
    if score <= rules.SAT_LOW:
        _open_revisit(db, s, at, ticket)
    return s


def _open_revisit(db: Session, s: Survey, at: datetime, ticket: Ticket | None = None) -> Revisit:
    v = Revisit(no=_revisit_no(db, at), survey_id=s.id, due_at=at + timedelta(hours=rules.REVISIT_HOURS), created_at=at)
    if ticket:
        v.status, v.ticket_id, v.handler = "ticket", ticket.id, "系统"
        v.result = f"差评已自动转客服工单 {ticket.no}，由客服跟进"
    db.add(v)
    db.flush()
    what = rules.SAT_SOURCES[s.source] + (f" {s.score} 星" if s.score is not None else f" NPS {s.nps} 分")
    log(db, "revisit", v.id, "系统", "生成回访", f"{what}：{s.comment or '没写原因'}", at)
    return v


def on_order_rated(db: Session, o: ServiceOrder, stars: int, comment: str, at: datetime, ticket: Ticket | None):
    """服务单评价（系统默认好评不调这里）"""
    r = db.get(Resident, o.resident_id) if o.resident_id else None
    return record(
        db, "order", o.id, r, stars, comment, at, community_id=o.community_id, category=o.category, ticket=ticket
    )


def push_nps(db: Session, day: date, rnd: random.Random) -> int:
    """月初推 NPS：近 30 天活跃、90 天内没推过的居民里抽 20%。居民端还没有问卷入口，只推演示数据里的居民"""
    at = cn_day_start(day) + timedelta(hours=10)
    since = day - timedelta(days=rules.ACTIVE_DAYS)
    a, b = growth.dnum(since), growth.dnum(day)
    recent = set(
        db.scalars(
            select(Survey.resident_id).where(
                Survey.source == "nps", Survey.sent_at >= at - timedelta(days=rules.NPS_COOLDOWN_DAYS)
            )
        )
    )
    pool = [
        r
        for r in db.execute(
            select(Resident.id, Resident.community_id, Resident.active, Resident.registered_at).where(
                Resident.suspect == "", growth.SIMULATED
            )
        )
        if r.id not in recent and r.registered_at < at and any(a <= x <= b for x in r.active)
    ]
    picked = [r for r in pool if rnd.random() < rules.NPS_SAMPLE]
    for r in picked:
        db.add(Survey(source="nps", line="", resident_id=r.id, community_id=r.community_id, sent_at=at))
    db.flush()
    return len(picked)


NPS_WORDS = {
    "high": ["家门口的事基本都能办", "老人用着方便", "下单快，师傅靠谱", ""],
    "mid": ["还行，品类再多点就好", "", "价格有点贵"],
    "low": ["上门老是迟到", "AI 答非所问，最后还得打电话", "收费不透明，有材料费", "等了半天没人接单"],
}


def answer_nps(db: Session, s: Survey, score: int, comment: str, at: datetime) -> None:
    if s.source != "nps" or s.answered_at:
        raise FlowError("这份问卷已作答")
    if at > s.sent_at + timedelta(days=rules.NPS_ANSWER_DAYS):
        raise FlowError("问卷已过期")
    s.nps, s.comment, s.answered_at = score, comment[:200], at
    if score <= rules.NPS_DETRACTOR:
        s.reason = reason_of(comment)
        if comment.strip():
            _open_revisit(db, s, at)


# ---------------- 回访 ----------------


def _need(v: Revisit, *status: str) -> None:
    if v.status not in status:
        raise FlowError(f"回访现在是「{rules.REVISIT_STATUS[v.status]}」，不能这样操作")


def call(db: Session, v: Revisit, reached: bool, outcome: str, result: str, actor: str, at: datetime) -> None:
    """客服回访一次。没接通记一次（3 次没接通关闭）；接通了：解释清楚关闭，或问题属实转客服工单。"""
    _need(v, "new", "calling")
    v.handler, v.called_at = actor, v.called_at or at
    s = v.survey
    if not reached:
        v.tries += 1
        v.status = "calling"
        log(db, "revisit", v.id, actor, f"未接通（第 {v.tries} 次）", result, at)
        if v.tries >= rules.REVISIT_MAX_TRIES:
            v.status, v.outcome, v.closed_at = "closed", "unreachable", at
            log(db, "revisit", v.id, actor, "关闭", rules.REVISIT_OUTCOMES["unreachable"], at)
        return
    if not result.strip():
        raise FlowError("写一下居民怎么说")
    v.result = result.strip()
    if outcome == "explained":
        v.status, v.outcome, v.closed_at = "closed", "explained", at
        log(db, "revisit", v.id, actor, "已解释清楚，关闭", result, at)
        return
    if outcome != "valid":
        raise FlowError("回访结果选「已解释清楚」或「问题属实」")
    r = s.resident
    order_id = s.ref_id if s.source == "order" else None
    agent_id = s.ref_id if s.source == "ai" else None
    t, merged = care.register(
        db,
        channel="revisit",
        type_=rules.LINE_TICKET_TYPE.get(s.line, "其他"),
        community_id=s.community_id,
        resident=r.name if r else "匿名居民",
        phone=r.phone if r else "",
        content=f"满意度回访确认属实：{result.strip()}（原评价：{s.comment or '无文字'}）",
        order_id=order_id,
        agent_id=agent_id,
        actor=actor,
        at=at,
        by_system=True,
    )
    v.status, v.outcome, v.ticket_id = "ticket", "valid", t.id
    log(db, "revisit", v.id, actor, "问题属实，转客服工单", f"{t.no}{'（并到已有工单）' if merged else ''}", at)


def tick(db: Session, now: datetime) -> int:
    """转了客服工单的，工单办结就关闭回访；月初推 NPS（每月一次）"""
    n = 0
    rows = db.scalars(
        select(Revisit)
        .join(Ticket, Ticket.id == Revisit.ticket_id)
        .where(Revisit.status == "ticket", Ticket.status == "closed", Ticket.closed_at <= now)
    )
    for v in rows:
        v.status, v.outcome, v.closed_at = "closed", "ticket_done", v.ticket.closed_at
        what = rules.CLOSE_KINDS.get(v.ticket.close_kind or "", "办结")
        log(db, "revisit", v.id, "系统", "客服工单已办结，关闭", f"{v.ticket.no}：{what}", v.closed_at)
        n += 1
    today = cn_date(now)
    key = f"nps_{today:%Y-%m}"
    if not get_setting(db, key):
        set_setting(db, key, str(push_nps(db, today.replace(day=1), random.Random(f"nps-{today:%Y-%m}"))))
        n += 1
    return n


# ---------------- 模拟：每天居民端的评价 ----------------

AI_GOOD = ["回答很清楚", "很方便", "", "", "一下就查到了"]
AI_BAD = ["答非所问", "说的是去年的政策，过时了", "没用，最后还是打了电话", "听不懂我说的方言"]


def simulate_day(db: Session, day: date) -> None:
    """一天里：AI 对话结束后约 4% 的居民打分；NPS 问卷作答（7 天内，每天约 12%）"""
    rnd = random.Random(f"sat-{day}")
    base = cn_day_start(day)
    stats = db.scalars(select(DailyStat).where(DailyStat.day == day, DailyStat.role == "resident"))
    n = growth.dnum(day)
    pools: dict[int, list[int]] = {}
    for r in db.execute(select(Resident.id, Resident.community_id, Resident.active).where(growth.SIMULATED)):
        if n in r.active:
            pools.setdefault(r.community_id, []).append(r.id)
    for st in stats:
        k = sum(1 for _ in range(st.conversations) if rnd.random() < rules.AI_RATE_SHARE)
        if not k:
            continue
        good = st.answered / st.conversations if st.conversations else 0.8
        for _ in range(k):
            pool = pools.get(st.community_id)
            r = db.get(Resident, rnd.choice(pool)) if pool else None
            ok = rnd.random() < min(0.95, good + 0.05)
            score = rnd.choice([4, 5, 5]) if ok else rnd.choice([1, 2, 3])
            t = base + timedelta(minutes=rnd.randint(8 * 60, 22 * 60))
            record(
                db,
                "ai",
                st.agent_id,
                r,
                score,
                rnd.choice(AI_GOOD if ok else AI_BAD),
                t,
                community_id=st.community_id,
            )
    for s in db.scalars(select(Survey).where(Survey.source == "nps", Survey.answered_at.is_(None))):
        if (day - cn_date(s.sent_at)).days > rules.NPS_ANSWER_DAYS - 1 or cn_date(s.sent_at) > day:
            continue
        if rnd.random() < 0.12:
            r = s.resident
            x = rnd.random() + (r.stick - 0.3 if r else 0)
            score = rnd.choice([9, 10]) if x > 0.55 else rnd.choice([7, 8]) if x > 0.25 else rnd.randint(2, 6)
            tone = "high" if score >= 9 else "mid" if score >= 7 else "low"
            t = max(s.sent_at, base) + timedelta(minutes=rnd.randint(60, 12 * 60))
            answer_nps(db, s, score, rnd.choice(NPS_WORDS[tone]), t)


def sim_tick(db: Session, now: datetime) -> int:
    """补模拟到昨天（游标存在 Setting）"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, "sat_until")
    n = 0
    if cur:
        day = date.fromisoformat(cur) + timedelta(days=1)
        while day <= yesterday:
            simulate_day(db, day)
            day += timedelta(days=1)
            n += 1
    if cur != yesterday.isoformat():
        set_setting(db, "sat_until", yesterday.isoformat())
    return n


# ---------------- 统计 ----------------


def overview(db: Session, start: datetime, end: datetime) -> dict:
    """[start, end) 期间的满意度：各业务线均分 / 好评率 / 低分数，NPS，低分原因，回访情况"""
    rows = list(db.scalars(select(Survey).where(Survey.answered_at >= start, Survey.answered_at < end)))
    lines = {}
    for key, v in rules.SAT_LINES.items():
        if key == "care":
            tickets = list(
                db.scalars(
                    select(Ticket).where(Ticket.closed_at >= start, Ticket.closed_at < end, Ticket.score.is_not(None))
                )
            )
            scores = [t.score for t in tickets]
        else:
            scores = [s.score for s in rows if s.line == key and s.score is not None]
        lines[key] = {
            "name": v["name"],
            "count": len(scores),
            "avg": round(sum(scores) / len(scores), 2) if scores else None,
            "good": round(sum(x >= 4 for x in scores) / len(scores), 3) if scores else None,
            "low": sum(x <= rules.SAT_LOW for x in scores),
        }
    sent = list(db.scalars(select(Survey).where(Survey.source == "nps", Survey.sent_at >= start, Survey.sent_at < end)))
    got = [s.nps for s in sent if s.nps is not None]
    pro = sum(x >= rules.NPS_PROMOTER for x in got)
    det = sum(x <= rules.NPS_DETRACTOR for x in got)
    reasons: dict[str, int] = {}
    for s in rows:
        if s.reason:
            reasons[s.reason] = reasons.get(s.reason, 0) + 1
    vs = list(db.scalars(select(Revisit).where(Revisit.created_at >= start, Revisit.created_at < end)))
    called = [v for v in vs if v.called_at or v.status == "ticket"]
    return {
        "lines": lines,
        "nps": {
            "sent": len(sent),
            "answered": len(got),
            "promoters": pro,
            "passives": len(got) - pro - det,
            "detractors": det,
            "score": round((pro - det) / len(got) * 100) if got else None,
        },
        "reasons": sorted(reasons.items(), key=lambda x: -x[1]),
        "revisits": {
            "total": len(vs),
            "open": sum(v.status in ("new", "calling") for v in vs),
            "ontime": round(sum(1 for v in called if (v.called_at or v.created_at) <= v.due_at) / len(called), 3)
            if called
            else None,
            "by_outcome": {k: sum(v.outcome == k for v in vs) for k in rules.REVISIT_OUTCOMES},
        },
    }


def agent_names(db: Session) -> dict[int, str]:
    return {a.id: a.name for a in db.scalars(select(Agent))}
