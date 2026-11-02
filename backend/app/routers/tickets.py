from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import require
from ..models import House, Resident, Staff, Ticket, TicketEvent, Worker
from ..serial import ticket_out, worker_out
from ..services import assign_ticket, create_ticket, recommend_workers
from ..timeutil import utcnow

router = APIRouter(prefix="/api/tickets", tags=["工单"])
readers = require("manager", "supervisor", "duty", "cs")
editors = require("manager", "supervisor")


class TicketIn(BaseModel):
    house_id: int
    resident_id: int | None = None
    category: str
    urgency: str = "normal"
    title: str = Field(min_length=2, max_length=100)
    description: str = ""


class AssignIn(BaseModel):
    worker_id: int
    note: str = ""


class StatusIn(BaseModel):
    status: str
    note: str = ""


def _get(db: Session, ticket_id: int) -> Ticket:
    ticket = db.get(Ticket, ticket_id)
    if not ticket:
        raise HTTPException(404, "工单不存在")
    return ticket


@router.get("")
def list_tickets(
    status: str = "",
    urgency: str = "",
    q: str = "",
    only: str = "",
    db: Session = Depends(get_db),
    _: Staff = Depends(readers),
):
    stmt = select(Ticket).order_by(Ticket.id.desc())
    if status == "open":
        stmt = stmt.where(Ticket.status.in_(rules.OPEN_STATUSES))
    elif status:
        stmt = stmt.where(Ticket.status == status)
    if urgency:
        stmt = stmt.where(Ticket.urgency == urgency)
    if q:
        like = f"%{q}%"
        stmt = stmt.outerjoin(Resident, Ticket.resident_id == Resident.id).where(
            or_(Ticket.no.like(like), Ticket.title.like(like), Resident.name.like(like), Resident.phone.like(like))
        )
    items = [ticket_out(t) for t in db.scalars(stmt.limit(500)).all()]
    if only == "overdue":
        items = [t for t in items if t["overdue"]]
    elif only == "warning":
        items = [t for t in items if t["overdue"] or t["due_soon"]]
    return items


@router.post("")
def new_ticket(
    body: TicketIn,
    db: Session = Depends(get_db),
    staff: Staff = Depends(require("manager", "supervisor", "cs", "duty")),
):
    if not db.get(House, body.house_id):
        raise HTTPException(400, "房屋不存在")
    ticket = create_ticket(db, **body.model_dump(), source="manual", actor=staff.name)
    db.commit()
    return ticket_out(ticket, detail=True)


@router.get("/{ticket_id}")
def get_ticket(ticket_id: int, db: Session = Depends(get_db), _: Staff = Depends(readers)):
    return ticket_out(_get(db, ticket_id), detail=True)


@router.get("/{ticket_id}/candidates")
def candidates(ticket_id: int, db: Session = Depends(get_db), _: Staff = Depends(editors)):
    ticket = _get(db, ticket_id)
    recommended = recommend_workers(db, ticket.category)
    ids = {w.id for w, _ in recommended}
    others = [w for w in db.scalars(select(Worker).order_by(Worker.id)).all() if w.id not in ids]
    return {
        "skill": rules.CATEGORIES.get(ticket.category, "综合"),
        "recommended": [worker_out(w, n) for w, n in recommended],
        "others": [worker_out(w) for w in others],
    }


@router.post("/{ticket_id}/assign")
def assign(ticket_id: int, body: AssignIn, db: Session = Depends(get_db), staff: Staff = Depends(editors)):
    ticket = _get(db, ticket_id)
    worker = db.get(Worker, body.worker_id)
    if not worker:
        raise HTTPException(400, "师傅不存在")
    assign_ticket(db, ticket, worker, staff.name, body.note)
    db.commit()
    return ticket_out(ticket, detail=True)


@router.post("/{ticket_id}/status")
def change_status(ticket_id: int, body: StatusIn, db: Session = Depends(get_db), staff: Staff = Depends(editors)):
    ticket = _get(db, ticket_id)
    if body.status not in rules.TICKET_TRANSITIONS[ticket.status]:
        raise HTTPException(
            400,
            f"不能从「{rules.TICKET_STATUS[ticket.status]}」改为「{rules.TICKET_STATUS.get(body.status, body.status)}」",
        )
    if body.status == "closed" and not body.note.strip():
        raise HTTPException(400, "关闭工单需要填写原因")
    now = utcnow()
    ticket.status = body.status
    if body.status in ("done", "closed"):
        ticket.finished_at = now
    ticket.events.append(TicketEvent(at=now, actor=staff.name, action=rules.TICKET_STATUS[body.status], note=body.note))
    db.commit()
    return ticket_out(ticket, detail=True)
