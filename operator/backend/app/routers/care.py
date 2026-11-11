"""客服投诉统一受理（用户运营 · 客服投诉）。超时、处理方那边的结果都在查之前按时间补处理（run_tick）。"""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import care, rules
from ..db import get_db
from ..deps import audit, module
from ..models import Agent, Community, ServiceOrder, Ticket, User
from ..timeutil import iso, utcnow
from .service import events, run_tick

router = APIRouter(prefix="/api/care", tags=["care"])


def ticket_out(t: Ticket, now) -> dict:
    c = care.complaint_of(t)
    return {
        "id": t.id,
        "no": t.no,
        "channel": t.channel,
        "type": t.type,
        "priority": t.priority,
        "community": t.community.name,
        "community_id": t.community_id,
        "resident": t.resident,
        "phone": t.phone,
        "content": t.content,
        "order_id": t.order_id,
        "order_no": t.order.no if t.order else None,
        "provider": t.order.provider.short if t.order and t.order.provider else None,
        "agent": t.agent.name if t.agent else None,
        "status": t.status,
        "target": t.target,
        "complaint_id": c.id if c else None,
        "complaint_status": c.status if c else None,
        "feedback_id": t.feedback_id,
        "feedback_status": t.feedback.status if t.feedback else None,
        "ext_no": t.ext_no,
        "result": t.result,
        "handler": t.handler,
        "escalated": t.escalated,
        "escalate_reason": t.escalate_reason,
        "urges": t.urges,
        "reopens": t.reopens,
        "visit_tries": t.visit_tries,
        "score": t.score,
        "close_kind": t.close_kind,
        "gov_reply": t.gov_reply,
        "created_at": iso(t.created_at),
        "respond_due": iso(t.respond_due),
        "responded_at": iso(t.responded_at),
        "routed_at": iso(t.routed_at),
        "due_at": iso(t.due_at),
        "done_at": iso(t.done_at),
        "visit_due": iso(t.visit_due),
        "closed_at": iso(t.closed_at),
        **care.flags(t, now),
    }


@router.get("/options")
def options(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    return {
        "channels": rules.TICKET_CHANNELS,
        "types": rules.TICKET_TYPES,
        "targets": rules.TICKET_TARGETS,
        "simulated": rules.TICKET_SIMULATED,
        "status": rules.TICKET_STATUS,
        "priority": rules.TICKET_PRIORITY,
        "limit": rules.TICKET_LIMIT,
        "urgent_words": rules.URGENT_WORDS,
        "merge_hours": rules.MERGE_HOURS,
        "urge_to_high": rules.URGE_TO_HIGH,
        "visit_limit_h": rules.VISIT_LIMIT_H,
        "visit_max_tries": rules.VISIT_MAX_TRIES,
        "satisfied_min": rules.SATISFIED_MIN,
        "reopen_escalate": rules.REOPEN_ESCALATE,
        "close_kinds": rules.CLOSE_KINDS,
        "feedback_tags": rules.FEEDBACK_TAGS,
        "liability": rules.LIABILITY,
        "complaint_status": rules.COMPLAINT_STATUS,
        "feedback_status": rules.FEEDBACK_STATUS,
        "communities": [
            {"id": c.id, "name": c.name}
            for c in db.scalars(select(Community).where(Community.active).order_by(Community.id))
        ],
        "agents": [{"id": a.id, "name": a.name} for a in db.scalars(select(Agent).order_by(Agent.id))],
    }


@router.get("/tickets")
def tickets(_: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = list(db.scalars(select(Ticket).order_by(Ticket.created_at.desc())))
    return {"rows": [ticket_out(t, now) for t in rows], "stats": care.stats(rows, now)}


def _get(db: Session, tid: int) -> Ticket:
    t = db.get(Ticket, tid)
    if not t:
        raise HTTPException(404, "没有这张工单")
    return t


@router.get("/tickets/{tid}")
def ticket_detail(tid: int, _: User = Depends(module("users")), db: Session = Depends(get_db)):
    run_tick(db)
    t = _get(db, tid)
    now = utcnow()
    same = []
    if t.phone or t.order_id:
        cond = Ticket.phone == t.phone if t.phone else Ticket.order_id == t.order_id
        same = db.scalars(select(Ticket).where(cond, Ticket.id != t.id).order_by(Ticket.created_at.desc()).limit(5))
    return {
        **ticket_out(t, now),
        "events": events(db, "ticket", t.id),
        "complaints": [
            {
                "id": c.id,
                "status": c.status,
                "liability": c.liability,
                "compensation": c.compensation,
                "judge_note": c.judge_note,
                "content": c.content,
                "created_at": iso(c.created_at),
            }
            for c in t.complaints
        ],
        "feedback": (
            {
                "id": t.feedback.id,
                "status": t.feedback.status,
                "tag": t.feedback.tag,
                "assignee": t.feedback.assignee.name if t.feedback.assignee else None,
                "solution": t.feedback.solution,
            }
            if t.feedback
            else None
        ),
        "order": (
            {
                "id": t.order.id,
                "no": t.order.no,
                "service": t.order.service,
                "amount": t.order.amount,
                "status": t.order.status,
                "provider": t.order.provider.short if t.order.provider else None,
                "rating": t.order.rating,
                "closed_at": iso(t.order.closed_at),
            }
            if t.order
            else None
        ),
        "history": [
            {"id": x.id, "no": x.no, "type": x.type, "status": x.status, "created_at": iso(x.created_at)} for x in same
        ],
        "alarm": (
            {"id": al.id, "no": al.no, "status": al.status, "sn": al.device.sn}
            if (al := care.ticket_alarm(db, t))
            else None
        ),
    }


@router.get("/orders")
def orders(
    community_id: int, q: str = "", _: User = Depends(module("users")), db: Session = Depends(get_db)
) -> list[dict]:
    """登记 / 分派时关联服务单：这个小区近 30 天、已派给服务商的单，按居民称呼或单号搜"""
    stmt = select(ServiceOrder).where(
        ServiceOrder.community_id == community_id,
        ServiceOrder.provider_id.is_not(None),
        ServiceOrder.created_at >= utcnow() - timedelta(days=30),
    )
    if q.strip():
        stmt = stmt.where(or_(ServiceOrder.resident.contains(q.strip()), ServiceOrder.no.contains(q.strip())))
    rows = db.scalars(stmt.order_by(ServiceOrder.created_at.desc()).limit(20))
    return [
        {
            "id": o.id,
            "no": o.no,
            "resident": o.resident,
            "service": o.service,
            "provider": o.provider.short,
            "status": o.status,
            "created_at": iso(o.created_at),
        }
        for o in rows
    ]


class RegisterIn(BaseModel):
    channel: str
    type: str
    community_id: int
    resident: str = Field(max_length=40)
    phone: str = Field(max_length=20)
    content: str = Field(max_length=1000)
    order_id: int | None = None
    agent_id: int | None = None


@router.post("/tickets")
def register(body: RegisterIn, user: User = Depends(module("users", write=True)), db: Session = Depends(get_db)):
    run_tick(db)
    t, merged = care.register(
        db,
        channel=body.channel,
        type_=body.type,
        community_id=body.community_id,
        resident=body.resident,
        phone=body.phone,
        content=body.content,
        order_id=body.order_id,
        agent_id=body.agent_id,
        actor=user.name,
        at=utcnow(),
    )
    audit(db, user, "users", "催办并单" if merged else "登记投诉", t.no, body.content[:60])
    db.commit()
    return {"id": t.id, "no": t.no, "merged": merged}


class ActIn(BaseModel):
    note: str = Field("", max_length=500)
    target: str | None = None
    order_id: int | None = None
    tag: str = "off_topic"
    reached: bool = True
    score: int | None = None
    gov_reply: str = Field("", max_length=500)
    device_id: int | None = None  # 转设备运维时指明哪台设备（在运维监控开告警）


ACTS = {
    "contact": "联系居民",
    "route": "分派",
    "finish": "客服处理完",
    "reply": "模拟对方回单",
    "visit": "回访",
    "withdraw": "居民撤诉",
}


@router.post("/tickets/{tid}/{act}")
def ticket_act(
    tid: int,
    act: str,
    body: ActIn,
    user: User = Depends(module("users", write=True)),
    db: Session = Depends(get_db),
):
    if act not in ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    t = _get(db, tid)
    now, who, admin = utcnow(), user.name, user.role in rules.ESCALATE_ROLES
    out: dict = {"ok": True}
    if act == "contact":
        care.contact(db, t, body.note, who, now)
    elif act == "route":
        care.route(
            db,
            t,
            body.target or "",
            who,
            now,
            order_id=body.order_id,
            tag=body.tag,
            note=body.note,
            device_id=body.device_id,
        )
    elif act == "finish":
        care.finish_self(db, t, body.note, who, now)
    elif act == "reply":
        care.sim_reply(db, t, body.note, now)
    elif act == "visit":
        out["result"] = care.visit(
            db, t, body.reached, body.score, body.note, who, now, admin=admin, gov_reply=body.gov_reply
        )
    elif act == "withdraw":
        care.withdraw(db, t, body.note, who, now, admin=admin, gov_reply=body.gov_reply)
    audit(db, user, "users", ACTS[act], t.no, body.note[:60])
    db.commit()
    return out
