from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models.alerts import Alert, AlertEvent
from ..models.staff import Staff
from ..models.tickets import Ticket, TicketEvent
from ..rules.eldercare import ALERT_OUTCOMES
from ..rules.tickets import OPEN_STATUSES
from ..serial.alerts import alert_out
from ..services.staff import log_operation
from ..services.vault_emergency import close_alert, lock_alert
from ..timeutil import utcnow

router = APIRouter(prefix="/api/alerts", tags=["值班告警"])
duty = require("duty", "manager")


class HandleIn(BaseModel):
    outcome: str
    note: str = ""


@router.get("")
def list_alerts(scope: str = "active", db: Session = Depends(get_db), staff: Staff = Depends(duty)):
    stmt = select(Alert).order_by(Alert.id.desc())
    if scope == "active":
        stmt = stmt.where(Alert.status != "handled")
    elif scope == "handled":
        stmt = stmt.where(Alert.status == "handled").limit(100)
    return [alert_out(a, include_health_note=staff.role != "duty") for a in db.scalars(stmt).all()]


@router.get("/pulse")
def pulse(db: Session = Depends(get_db), _: Staff = Depends(duty)):
    """值班页每 3 秒轮询：有新告警时 latest_id 变大，前端据此响铃弹窗。"""
    active = db.scalar(select(func.count()).select_from(Alert).where(Alert.status != "handled")) or 0
    latest = db.scalar(select(func.max(Alert.id))) or 0
    return {"active": active, "latest_id": latest}


@router.post("/{alert_id}/handle")
def handle(
    alert_id: int, body: HandleIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(duty)
):
    alert = lock_alert(db, alert_id)
    if not alert:
        raise HTTPException(404, "告警不存在")
    if alert.status == "handled":
        raise HTTPException(400, "该告警已处置")
    if body.outcome not in ALERT_OUTCOMES:
        raise HTTPException(400, "请选择处置结果")
    now = utcnow()
    alert.status, alert.outcome, alert.note = "handled", body.outcome, body.note
    alert.handled_at, alert.handled_by = now, staff.name
    close_alert(db, alert.id, now)
    alert.events.append(
        AlertEvent(at=now, text=f"{staff.name} 确认已处置：{body.outcome}{'，' + body.note if body.note else ''}")
    )
    if alert.ticket_id:
        ticket = db.get(Ticket, alert.ticket_id)
        if ticket and ticket.status in OPEN_STATUSES:
            ticket.status, ticket.finished_at = "done", now
            ticket.events.append(
                TicketEvent(at=now, actor=staff.name, action="已完成", note=f"呼救已处置：{body.outcome}")
            )
    detail = f"{body.outcome}{'；' + body.note if body.note else ''}"
    log_operation(db, request, staff, "alert_handle", f"告警 #{alert.id} {alert.elder.name}", detail)
    db.commit()
    return alert_out(alert, include_health_note=staff.role != "duty")
