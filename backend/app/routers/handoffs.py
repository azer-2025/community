from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import case, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.handoffs import Handoff, HandoffMessage
from ..models.staff import Staff
from ..serial.handoffs import handoff_out
from ..timeutil import utcnow

router = APIRouter(prefix="/api/handoffs", tags=["人工坐席"])
cs = require("cs")


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


def _get(db: Session, handoff_id: int) -> Handoff:
    handoff = db.get(Handoff, handoff_id)
    if not handoff:
        raise HTTPException(404, "会话不存在")
    return handoff


@router.get("")
def list_handoffs(scope: str = "open", db: Session = Depends(get_db), _: Staff = Depends(cs)):
    # 待接入在最前，按转人工时间先来先接；进行中、已结束按最新在前
    order = case((Handoff.status == "waiting", 0), (Handoff.status == "active", 1), else_=2)
    waiting_first_come = case((Handoff.status == "waiting", Handoff.created_at))
    stmt = select(Handoff).order_by(order, waiting_first_come, Handoff.created_at.desc())
    stmt = (
        stmt.where(Handoff.status != "closed") if scope == "open" else stmt.where(Handoff.status == "closed").limit(50)
    )
    return [handoff_out(h) for h in db.scalars(stmt).all()]


@router.get("/{handoff_id}")
def get_handoff(handoff_id: int, db: Session = Depends(get_db), _: Staff = Depends(cs)):
    return handoff_out(_get(db, handoff_id), detail=True)


@router.post("/{handoff_id}/claim")
def claim(handoff_id: int, db: Session = Depends(get_db), staff: Staff = Depends(cs)):
    handoff = _get(db, handoff_id)
    if handoff.status != "waiting":
        raise HTTPException(400, "会话已被接入或已结束")
    handoff.status, handoff.staff = "active", staff
    handoff.messages.append(HandoffMessage(sender="system", text=f"物业客服 {staff.name} 已接入", at=utcnow()))
    db.commit()
    return handoff_out(handoff, detail=True)


@router.post("/{handoff_id}/messages")
def reply(handoff_id: int, body: MessageIn, db: Session = Depends(get_db), staff: Staff = Depends(cs)):
    handoff = _get(db, handoff_id)
    if handoff.status != "active" or (handoff.staff_id != staff.id and staff.role != "admin"):
        raise HTTPException(400, "请先接入该会话")
    # 回复由网关推回居民端（W6-01 人工转接 MCP）；这里只负责落库
    handoff.messages.append(HandoffMessage(sender="staff", text=body.text, at=utcnow()))
    db.commit()
    return handoff_out(handoff, detail=True)


@router.post("/{handoff_id}/close")
def close(handoff_id: int, db: Session = Depends(get_db), staff: Staff = Depends(cs)):
    handoff = _get(db, handoff_id)
    if handoff.status == "closed":
        raise HTTPException(400, "会话已结束")
    now = utcnow()
    handoff.status, handoff.closed_at = "closed", now
    handoff.messages.append(HandoffMessage(sender="system", text=f"{staff.name} 结束了会话", at=now))
    db.commit()
    return handoff_out(handoff, detail=True)
