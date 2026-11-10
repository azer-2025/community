import random
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, Alert, Conversation, InspectionPlan, RiskRule, User
from ..serial import alert_out, conversation_out, user_brief
from ..services import detect_alerts
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/risk", tags=["风控巡检"])

# ---------- 抽检池 ----------


@router.get("/reviews")
def reviews(
    state: str = "pending",
    agent_id: int | None = None,
    verdict: str | None = None,
    user: User = Depends(module("risk")),
    db: Session = Depends(get_db),
):
    stmt = select(Conversation).where(Conversation.sampled).order_by(Conversation.started_at.desc())
    if state == "pending":
        stmt = stmt.where(Conversation.verdict.is_(None))
    elif state == "done":
        stmt = stmt.where(Conversation.verdict.is_not(None))
    if agent_id:
        stmt = stmt.where(Conversation.agent_id == agent_id)
    if verdict:
        stmt = stmt.where(Conversation.verdict == verdict)
    rows = db.scalars(stmt.limit(200)).all()
    counts = dict(
        db.execute(
            select(Conversation.verdict, func.count()).where(Conversation.sampled).group_by(Conversation.verdict)
        ).all()
    )
    names = {r.id: r.name for r in db.scalars(select(RiskRule))}
    return {
        "items": [{**conversation_out(c), "rule_names": [names.get(i, "") for i in c.rule_hits]} for c in rows],
        "counts": {"pending": counts.get(None, 0), **{k: counts.get(k, 0) for k in rules.VERDICTS}},
    }


class ReviewIn(BaseModel):
    verdict: str
    note: str = Field("", max_length=500)


@router.post("/reviews/{conv_id}")
def review(conv_id: int, body: ReviewIn, user: User = Depends(module("risk")), db: Session = Depends(get_db)):
    """复核一条对话。测试角色也能复核（巡检是测试的本职）。"""
    c = db.get(Conversation, conv_id)
    if not c or not c.sampled:
        raise HTTPException(404, "抽检池里没有这条对话")
    if body.verdict not in rules.VERDICTS:
        raise HTTPException(400, "不认识的结论")
    if body.verdict in ("wrong", "risk") and not body.note.strip():
        raise HTTPException(400, "判为错误或违规时要写明问题在哪")
    c.verdict, c.review_note, c.reviewer_id, c.reviewed_at = body.verdict, body.note, user.id, utcnow()
    audit(
        db,
        user,
        "risk",
        "抽检复核",
        f"对话 #{c.id}",
        rules.VERDICTS[body.verdict] + (f"：{body.note}" if body.note else ""),
    )
    db.commit()
    return {"ok": True}


class SampleIn(BaseModel):
    size: int = Field(20, ge=1, le=200)
    scenes: list[str] = []
    agent_ids: list[int] = []
    days: int = Field(7, ge=1, le=90)


def pull_sample(db: Session, size: int, scenes: list[str], agent_ids: list[int], days: int) -> int:
    stmt = (
        select(Conversation)
        .join(Agent)
        .where(~Conversation.sampled, Conversation.started_at >= utcnow() - timedelta(days=days))
    )
    if scenes:
        stmt = stmt.where(Agent.scene.in_(scenes))
    if agent_ids:
        stmt = stmt.where(Conversation.agent_id.in_(agent_ids))
    pool = db.scalars(stmt).all()
    # 命中过风险规则、转人工、未解决的优先抽
    pool.sort(key=lambda c: (not c.rule_hits, c.outcome == "answered", random.random()))
    picked = pool[:size]
    for c in picked:
        c.sampled = True
    return len(picked)


@router.post("/sample")
def sample(body: SampleIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)):
    n = pull_sample(db, body.size, body.scenes, body.agent_ids, body.days)
    audit(
        db,
        user,
        "risk",
        "手动抽样",
        f"{n} 条",
        f"场景：{'、'.join(rules.SCENES[s] for s in body.scenes) or '全部'}；近 {body.days} 天",
    )
    db.commit()
    return {"picked": n}


# ---------- 敏感词与拦截规则 ----------


def rule_out(r: RiskRule, hits: int = 0) -> dict:
    return {
        "id": r.id,
        "name": r.name,
        "category": r.category,
        "words": r.words,
        "action": r.action,
        "action_name": rules.RULE_ACTIONS[r.action],
        "reply": r.reply,
        "enabled": r.enabled,
        "updated_at": iso(r.updated_at),
        "hits_7d": hits,
    }


@router.get("/rules")
def list_rules(user: User = Depends(module("risk")), db: Session = Depends(get_db)):
    from collections import Counter

    cnt = Counter()
    for c in db.scalars(select(Conversation).where(Conversation.started_at >= utcnow() - timedelta(days=7))):
        cnt.update(c.rule_hits)
    return [rule_out(r, cnt[r.id]) for r in db.scalars(select(RiskRule).order_by(RiskRule.id))]


class RuleIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    category: str
    words: list[str] = Field(min_length=1)
    action: str
    reply: str = Field("", max_length=500)
    enabled: bool = True


def check_rule(body: RuleIn) -> None:
    if body.category not in rules.RULE_CATEGORIES:
        raise HTTPException(400, "不认识的风险类别")
    if body.action not in rules.RULE_ACTIONS:
        raise HTTPException(400, "不认识的处置方式")
    if body.action != "flag" and not body.reply.strip():
        raise HTTPException(400, "拒答或转人工要配兜底话术")
    body.words = [w.strip() for w in body.words if w.strip()]
    if not body.words:
        raise HTTPException(400, "至少要有一个词")


@router.post("/rules")
def create_rule(body: RuleIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)):
    check_rule(body)
    r = RiskRule(**body.model_dump(), updated_by=user.id)
    db.add(r)
    audit(db, user, "risk", "新增规则", body.name, "、".join(body.words))
    db.commit()
    return {"id": r.id}


@router.put("/rules/{rule_id}")
def update_rule(
    rule_id: int, body: RuleIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)
):
    r = db.get(RiskRule, rule_id)
    if not r:
        raise HTTPException(404, "没有这条规则")
    check_rule(body)
    for k, v in body.model_dump().items():
        setattr(r, k, v)
    r.updated_by, r.updated_at = user.id, utcnow()
    audit(db, user, "risk", "修改规则" if body.enabled else "停用规则", body.name, "、".join(body.words))
    db.commit()
    return {"ok": True}


class PreviewIn(BaseModel):
    words: list[str]
    text: str = ""


@router.post("/rules/preview")
def preview(body: PreviewIn, user: User = Depends(module("risk")), db: Session = Depends(get_db)):
    """预览命中效果：这段文字命中哪些词；近 30 天的线上提问里会命中多少条。"""
    words = [w.strip() for w in body.words if w.strip()]
    in_text = [w for w in words if w in body.text]
    samples = []
    total = 0
    for c in db.scalars(
        select(Conversation)
        .where(Conversation.started_at >= utcnow() - timedelta(days=30))
        .order_by(Conversation.started_at.desc())
    ):
        q = " ".join(t["q"] for t in c.turns)
        hit = [w for w in words if w in q]
        if hit:
            total += 1
            if len(samples) < 8:
                samples.append({"id": c.id, "q": c.turns[0]["q"], "agent": c.agent.name, "words": hit})
    return {"in_text": in_text, "hits_30d": total, "samples": samples}


# ---------- 风险告警 ----------


@router.get("/alerts")
def alerts(status: str | None = None, user: User = Depends(module("risk")), db: Session = Depends(get_db)):
    stmt = select(Alert).order_by(Alert.created_at.desc())
    if status == "active":
        stmt = stmt.where(Alert.status != "closed")
    elif status:
        stmt = stmt.where(Alert.status == status)
    rows = sorted(
        db.scalars(stmt.limit(200)).all(),
        key=lambda a: (a.status == "closed", rules.ALERT_ORDER[a.level], -a.created_at.timestamp()),
    )
    return [alert_out(a) for a in rows]


class AlertIn(BaseModel):
    status: str
    note: str = Field("", max_length=500)


@router.post("/alerts/{alert_id}")
def handle_alert(
    alert_id: int, body: AlertIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)
):
    a = db.get(Alert, alert_id)
    if not a:
        raise HTTPException(404, "没有这条告警")
    if body.status not in ("ack", "closed"):
        raise HTTPException(400, "只能改成处理中或已关闭")
    if body.status == "closed" and not body.note.strip():
        raise HTTPException(400, "关闭告警要写处理结果")
    a.status, a.handled_by = body.status, user.id
    if body.note:
        a.handle_note = body.note
    if body.status == "closed":
        a.closed_at = utcnow()
    audit(db, user, "risk", "处理告警", a.title, f"{rules.ALERT_STATUS[body.status]}：{body.note}")
    db.commit()
    return {"ok": True}


@router.post("/detect")
def detect(user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)):
    n = detect_alerts(db)
    audit(db, user, "risk", "立即检测", f"新增 {n} 条告警")
    db.commit()
    return {"new": n}


# ---------- 巡检计划 ----------


def plan_out(p: InspectionPlan) -> dict:
    nxt = (p.last_run_at + timedelta(days=p.every_days)) if p.last_run_at else utcnow()
    return {
        "id": p.id,
        "name": p.name,
        "scenes": p.scenes,
        "scene_names": [rules.SCENES[s] for s in p.scenes],
        "agent_ids": p.agent_ids,
        "every_days": p.every_days,
        "sample_size": p.sample_size,
        "owner": user_brief(p.owner),
        "enabled": p.enabled,
        "last_run_at": iso(p.last_run_at),
        "next_run_at": iso(nxt),
        "due": p.enabled and nxt <= utcnow(),
        "note": p.note,
    }


@router.get("/plans")
def plans(user: User = Depends(module("risk")), db: Session = Depends(get_db)):
    return [plan_out(p) for p in db.scalars(select(InspectionPlan).order_by(InspectionPlan.id))]


class PlanIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    scenes: list[str] = []
    agent_ids: list[int] = []
    every_days: int = Field(7, ge=1, le=90)
    sample_size: int = Field(20, ge=1, le=200)
    owner_id: int | None = None
    enabled: bool = True
    note: str = Field("", max_length=200)


@router.post("/plans")
def create_plan(body: PlanIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)):
    if set(body.scenes) - set(rules.SCENES):
        raise HTTPException(400, "不认识的场景")
    p = InspectionPlan(**body.model_dump())
    p.owner_id = body.owner_id or user.id
    db.add(p)
    audit(db, user, "risk", "新建巡检计划", body.name)
    db.commit()
    return {"id": p.id}


@router.put("/plans/{plan_id}")
def update_plan(
    plan_id: int, body: PlanIn, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)
):
    p = db.get(InspectionPlan, plan_id)
    if not p:
        raise HTTPException(404, "没有这个计划")
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    audit(db, user, "risk", "修改巡检计划", body.name)
    db.commit()
    return {"ok": True}


@router.post("/plans/{plan_id}/run")
def run_plan(plan_id: int, user: User = Depends(module("risk", write=True)), db: Session = Depends(get_db)):
    p = db.get(InspectionPlan, plan_id)
    if not p:
        raise HTTPException(404, "没有这个计划")
    n = pull_sample(db, p.sample_size, p.scenes, p.agent_ids, p.every_days)
    p.last_run_at = utcnow()
    audit(db, user, "risk", "执行巡检", p.name, f"抽到 {n} 条进抽检池")
    db.commit()
    return {"picked": n}
