from collections import Counter
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import module
from ..models import Agent, AgentVersion, Alert, Conversation, DailyStat, Feedback, KbDoc, KnowledgeBase, RiskRule, User
from ..serial import alert_out, feedback_out
from ..services import doc_status, platform_on
from ..timeutil import cn_day_start, cn_today
from . import compute as compute_router

router = APIRouter(prefix="/api/dashboard", tags=["运营驾驶舱"])

SUMS = ("conversations", "users", "answered", "refused", "transferred", "complaints", "turns", "exposures")


def day_totals(db: Session, day_from, day_to, agent_id: int | None = None) -> dict:
    stmt = select(*[func.coalesce(func.sum(getattr(DailyStat, k)), 0) for k in SUMS]).where(
        DailyStat.day >= day_from, DailyStat.day <= day_to
    )
    if agent_id:
        stmt = stmt.where(DailyStat.agent_id == agent_id)
    row = db.execute(stmt).one()
    return dict(zip(SUMS, row, strict=True))


def rates(t: dict) -> dict:
    c = t["conversations"] or 1
    return {
        "success_rate": round(t["answered"] / c, 4),
        "transfer_rate": round(t["transferred"] / c, 4),
        "refuse_rate": round(t["refused"] / c, 4),
    }


def pending_iteration(db: Session) -> list[int]:
    """待迭代：有比当前版本新、还没发布的版本，或有「迭代智能体配置」类反馈还没修完。"""
    ids = set()
    for a in db.scalars(select(Agent).where(Agent.status != "archived")):
        latest = db.scalar(select(func.max(AgentVersion.number)).where(AgentVersion.agent_id == a.id))
        if a.current_version and latest and latest > a.current_version.number:
            ids.add(a.id)
    for f in db.scalars(
        select(Feedback).where(Feedback.resolution == "agent", Feedback.status.in_(("pending", "processing")))
    ):
        if f.agent_id:
            ids.add(f.agent_id)
    return sorted(ids)


@router.get("")
def dashboard(user: User = Depends(module("dashboard")), db: Session = Depends(get_db)):
    today = cn_today()
    yesterday = today - timedelta(days=1)
    t_today = day_totals(db, today, today)
    t_yday = day_totals(db, yesterday, yesterday)
    count = lambda stmt: db.scalar(select(func.count()).select_from(stmt.subquery()))  # noqa: E731
    status_count = dict(db.execute(select(Agent.status, func.count()).group_by(Agent.status)).all())
    docs = db.scalars(select(KbDoc)).all()
    feedback_today = count(select(Feedback.id).where(Feedback.created_at >= cn_day_start(today)))

    # 近 14 天趋势
    trend = []
    rows = db.execute(
        select(
            DailyStat.day,
            func.sum(DailyStat.conversations),
            func.sum(DailyStat.answered),
            func.sum(DailyStat.transferred),
        )
        .where(DailyStat.day >= today - timedelta(days=13))
        .group_by(DailyStat.day)
        .order_by(DailyStat.day)
    ).all()
    for day, conv, ans, tr in rows:
        trend.append(
            {
                "day": day.isoformat(),
                "conversations": conv,
                "success_rate": round(ans / (conv or 1), 4),
                "transfer_rate": round(tr / (conv or 1), 4),
            }
        )

    # 近 7 天各智能体
    week = db.execute(
        select(
            DailyStat.agent_id,
            func.sum(DailyStat.conversations),
            func.sum(DailyStat.answered),
            func.sum(DailyStat.complaints),
        )
        .where(DailyStat.day >= today - timedelta(days=6))
        .group_by(DailyStat.agent_id)
    ).all()
    agents = {a.id: a for a in db.scalars(select(Agent))}
    top = sorted(
        [
            {
                "id": aid,
                "name": agents[aid].name,
                "scene_name": rules.SCENES[agents[aid].scene],
                "status": agents[aid].status,
                "status_name": rules.AGENT_STATUS[agents[aid].status],
                "conversations": c,
                "success_rate": round(ans / (c or 1), 4),
                "complaints": cp,
            }
            for aid, c, ans, cp in week
        ],
        key=lambda x: -x["conversations"],
    )
    by_scene = Counter()
    for x in top:
        by_scene[x["scene_name"]] += x["conversations"]

    # 近 7 天敏感命中
    hits = Counter()
    for c in db.scalars(select(Conversation).where(Conversation.started_at >= cn_day_start(today - timedelta(days=6)))):
        hits.update(c.rule_hits)
    rule_names = {r.id: r for r in db.scalars(select(RiskRule))}
    sensitive = [
        {"id": rid, "name": rule_names[rid].name, "category": rule_names[rid].category, "hits": n}
        for rid, n in hits.most_common(5)
        if rid in rule_names
    ]

    alerts = sorted(
        db.scalars(select(Alert).where(Alert.status != "closed")).all(),
        key=lambda a: (rules.ALERT_ORDER[a.level], a.status != "open", -a.created_at.timestamp()),
    )[:6]
    risky_agents = sorted([x for x in top if x["complaints"] > 0], key=lambda x: -x["complaints"])[:4]
    new_feedback = db.scalars(
        select(Feedback).where(Feedback.status == "pending").order_by(Feedback.created_at.desc()).limit(5)
    ).all()

    return {
        "platform_ai_enabled": platform_on(db),
        "supply": {
            "online": status_count.get("online", 0),
            "gray": status_count.get("gray", 0),
            "testing": status_count.get("testing", 0),
            "draft": status_count.get("draft", 0),
            "pending_iteration": len(pending_iteration(db)),
            "kbs": count(select(KnowledgeBase.id)),
            "docs": len(docs),
            "docs_expiring": sum(1 for d in docs if doc_status(d) in ("expiring", "expired")),
        },
        "today": {**t_today, **rates(t_today), "feedback": feedback_today},
        "yesterday": {**t_yday, **rates(t_yday)},
        "trend": trend,
        "by_scene": [{"name": k, "value": v} for k, v in by_scene.most_common()],
        "top_agents": top[:6],
        "alerts": [alert_out(a) for a in alerts],
        "open_alerts": count(select(Alert.id).where(Alert.status != "closed")),
        "risky_agents": risky_agents,
        "sensitive": sensitive,
        "new_feedback": [feedback_out(f) for f in new_feedback],
        "pending_feedback": count(select(Feedback.id).where(Feedback.status == "pending")),
    }


@router.get("/compute", include_in_schema=False)
def compute_summary(_: User = Depends(module("compute")), db: Session = Depends(get_db)):
    """全局看板「Token 与算力」里闲时出租、算力利用率的实时数字"""
    return compute_router.summary(db)
