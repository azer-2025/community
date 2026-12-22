from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, joinedload

from ..db import get_db
from ..deps import require
from ..models.houses import House, Resident
from ..models.staff import Staff
from ..models.tickets import Ticket, TicketEvent
from ..models.workers import Worker
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import CATEGORIES, OPEN_STATUSES, TICKET_STATUS, TICKET_TRANSITIONS, URGENCY_LIMIT
from ..serial.tickets import ticket_out
from ..serial.workers import worker_out
from ..services.staff import log_operation
from ..services.tickets import (
    assign_ticket,
    create_resident_ticket,
    create_ticket,
    due_soon_at,
    recommend_workers,
)
from ..timeutil import cn_iso, utcnow

router = APIRouter(prefix="/api/tickets", tags=["工单"])
# 内部接口：main.py 挂到 /api/internal/tickets，只认服务令牌，给工单 MCP（mcp/hys_ticket/）用
internal = APIRouter(prefix="/tickets", tags=["内部：工单"])
readers = require("manager", "supervisor", "duty", "cs")
editors = require("manager", "supervisor")


class TicketIn(BaseModel):
    house_id: int
    resident_id: int | None = None
    category: str
    urgency: str = "normal"
    title: str = Field(min_length=2, max_length=100)
    description: str = ""


class ResidentTicketIn(BaseModel):
    """居民报修：resident_id、house_id 是 MCP 从网关注入的身份里取的，不是模型填的。"""

    resident_id: int
    house_id: int
    category: str
    urgency: str
    title: str
    description: str = ""
    photos: list[int] = Field(default=[], description="居民传好的照片 file_id（POST /api/resident/uploads）")


class AssignIn(BaseModel):
    worker_id: int
    note: str = ""


class StatusIn(BaseModel):
    status: str
    note: str = ""


class BatchCloseIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)
    note: str = ""


class BatchAssignIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)
    worker_id: int
    note: str = ""


def _get(db: Session, ticket_id: int) -> Ticket:
    ticket = db.get(Ticket, ticket_id)
    if not ticket or ticket.source == DEMO_TICKET_SOURCE:
        raise HTTPException(404, "工单不存在")
    return ticket


def _get_many(db: Session, ids: list[int]) -> list[Ticket]:
    """批量操作的工单，按传入顺序；有不存在的直接报错。"""
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "工单重复选择")
    found = {
        t.id: t for t in db.scalars(select(Ticket).where(Ticket.id.in_(ids), Ticket.source != DEMO_TICKET_SOURCE)).all()
    }
    missing = [i for i in ids if i not in found]
    if missing:
        raise HTTPException(404, f"工单不存在：{', '.join(map(str, missing))}")
    return [found[i] for i in ids]


def _assign_logged(db: Session, request: Request, staff: Staff, ticket: Ticket, worker: Worker, note: str) -> None:
    """派单或改派，并记操作日志（B2-08）。"""
    previous = ticket.worker
    assign_ticket(db, ticket, worker, staff.name, note)
    detail = f"{previous.name} → {worker.name}" if previous else worker.name
    action = "ticket_reassign" if previous else "ticket_assign"
    log_operation(db, request, staff, action, f"工单 {ticket.no}", f"{detail}{'；' + note if note else ''}")


def _close_logged(db: Session, request: Request, staff: Staff, ticket: Ticket, status: str, note: str) -> None:
    """改工单状态；关闭工单记操作日志（B2-08）。"""
    _set_status(ticket, status, note, staff.name)
    if status == "closed":
        log_operation(db, request, staff, "ticket_close", f"工单 {ticket.no}", note)


def _set_status(ticket: Ticket, status: str, note: str, actor: str) -> None:
    if status not in TICKET_TRANSITIONS[ticket.status]:
        raise HTTPException(
            400,
            f"工单 {ticket.no} 不能从「{TICKET_STATUS[ticket.status]}」改为「{TICKET_STATUS.get(status, status)}」",
        )
    if status == "closed" and not note.strip():
        raise HTTPException(400, "关闭工单需要填写原因")
    now = utcnow()
    ticket.status = status
    if status in ("done", "closed"):
        ticket.finished_at = now
    ticket.events.append(TicketEvent(at=now, actor=actor, action=TICKET_STATUS[status], note=note))


@router.get("")
def list_tickets(
    status: str = "",
    urgency: str = "",
    q: str = "",
    only: str = "",
    db: Session = Depends(get_db),
    _: Staff = Depends(readers),
):
    stmt = (
        select(Ticket)
        .where(Ticket.source != DEMO_TICKET_SOURCE)
        .options(
            joinedload(Ticket.house).joinedload(House.building), joinedload(Ticket.resident), joinedload(Ticket.worker)
        )
    )
    if status == "open":
        stmt = stmt.where(Ticket.status.in_(OPEN_STATUSES))
    elif status:
        stmt = stmt.where(Ticket.status == status)
    now = utcnow()
    if only == "overdue":
        stmt = stmt.where(Ticket.status.in_(OPEN_STATUSES), Ticket.due_at < now)
    elif only == "warning":  # 已超时或快到期
        stmt = stmt.where(
            Ticket.status.in_(OPEN_STATUSES),
            or_(*(and_(Ticket.urgency == u, Ticket.due_at <= due_soon_at(u, now)) for u in URGENCY_LIMIT)),
        )
    # 未结束的单最紧急的在前（按截止时间），其余按建单时间最新在前
    open_only = only in ("overdue", "warning") or status == "open" or status in OPEN_STATUSES
    stmt = (
        stmt.order_by(Ticket.due_at, Ticket.id)
        if open_only
        else stmt.order_by(Ticket.created_at.desc(), Ticket.id.desc())
    )
    if urgency:
        stmt = stmt.where(Ticket.urgency == urgency)
    if q:
        like = f"%{q}%"
        stmt = stmt.outerjoin(Resident, Ticket.resident_id == Resident.id).where(
            or_(Ticket.no.like(like), Ticket.title.like(like), Resident.name.like(like), Resident.phone.like(like))
        )
    return [ticket_out(t) for t in db.scalars(stmt.limit(500)).all()]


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


# 批量操作（B1-17）：全部能做才一起提交，有一张不行就整批不做，并说明是哪一张、为什么。
# 要写在 /{ticket_id}/… 之前，否则 /batch/assign 会被当成 ticket_id=batch 匹配
@router.post("/batch/close")
def batch_close(body: BatchCloseIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(editors)):
    tickets = _get_many(db, body.ids)
    for ticket in tickets:
        _close_logged(db, request, staff, ticket, "closed", body.note)
    db.commit()
    return [ticket_out(t) for t in tickets]


@router.post("/batch/assign")
def batch_assign(body: BatchAssignIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(editors)):
    worker = db.get(Worker, body.worker_id)
    if not worker:
        raise HTTPException(400, "师傅不存在")
    tickets = _get_many(db, body.ids)
    for ticket in tickets:
        _assign_logged(db, request, staff, ticket, worker, body.note)
    db.commit()
    return [ticket_out(t) for t in tickets]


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
        "skill": CATEGORIES.get(ticket.category, "综合"),
        "recommended": [worker_out(w, n) for w, n in recommended],
        "others": [worker_out(w) for w in others],
    }


@router.post("/{ticket_id}/assign")
def assign(
    ticket_id: int, body: AssignIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(editors)
):
    ticket = _get(db, ticket_id)
    worker = db.get(Worker, body.worker_id)
    if not worker:
        raise HTTPException(400, "师傅不存在")
    _assign_logged(db, request, staff, ticket, worker, body.note)
    db.commit()
    return ticket_out(ticket, detail=True)


@router.post("/{ticket_id}/status")
def change_status(
    ticket_id: int, body: StatusIn, request: Request, db: Session = Depends(get_db), staff: Staff = Depends(editors)
):
    ticket = _get(db, ticket_id)
    _close_logged(db, request, staff, ticket, body.status, body.note)
    db.commit()
    return ticket_out(ticket, detail=True)


@internal.post("", status_code=201)
def resident_ticket(body: ResidentTicketIn, db: Session = Depends(get_db)):
    """居民经智能体报修建单（A2-23、A2-24）：没绑定这套房返回 403，分类、紧急度等不合规则返回 400，
    detail 都是能直接转告居民的话。"""
    ticket = create_resident_ticket(db, **body.model_dump())
    db.commit()
    return {
        "ticket_no": ticket.no,
        "title": ticket.title,
        "category": ticket.category,
        "urgency": ticket.urgency,
        "due_at": cn_iso(ticket.due_at),  # 北京时间：模型照着念给居民
    }
