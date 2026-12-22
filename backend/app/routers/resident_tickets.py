"""居民提交报修、查询当前住户组的工单。"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.audit import IdempotencyRecord
from ..models.houses import Resident
from ..models.tickets import Ticket
from ..rules.family_care import DEMO_TICKET_SOURCE
from ..rules.tickets import CATEGORIES, DEFAULT_URGENCY, OPEN_STATUSES, REPAIR_PHOTOS_MAX, TICKET_STATUS, URGENCY
from ..serial.tickets import ticket_out
from ..services import household, tickets
from ..timeutil import cn_iso

router = APIRouter(prefix="/api/resident/tickets", tags=["居民报修"])

SUMMARY_FIELDS = (
    "no",
    "title",
    "category",
    "urgency",
    "status",
    "worker",
    "overdue",
)


def _resident_out(ticket: Ticket, *, detail: bool = False) -> dict:
    data = ticket_out(ticket, detail=detail)
    result = {key: data[key] for key in SUMMARY_FIELDS}
    result.update(
        status_name=TICKET_STATUS[ticket.status],
        urgency_name=URGENCY[ticket.urgency],
        created_at=cn_iso(ticket.created_at),
        due_at=cn_iso(ticket.due_at),
        finished_at=cn_iso(ticket.finished_at),
    )
    if detail:
        events = [{**event, "at": cn_iso(row.at)} for row, event in zip(ticket.events, data["events"], strict=True)]
        result.update(
            id=ticket.id,
            assigned_at=cn_iso(ticket.assigned_at),
            rating=ticket.rating,
            address=data["house"],
            description=data["description"],
            events=events,
        )
    return result


def _scoped(db: Session, me: Resident):
    return select(Ticket).where(
        Ticket.house_id == me.house_id,
        Ticket.resident_id.in_([member.id for member in household.members(db, me)]),
        Ticket.source != DEMO_TICKET_SOURCE,
    )


@router.get("/meta")
def repair_meta(me: Resident = Depends(current_resident)):
    return {
        "address": me.house.label,
        "categories": list(CATEGORIES),
        "urgencies": URGENCY,
        "default_urgency": DEFAULT_URGENCY,
        "max_photos": REPAIR_PHOTOS_MAX,
    }


@router.get("")
def list_repairs(
    group: Literal["open", "done"] = "open",
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=100),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    query = _scoped(db, me).order_by(Ticket.id.desc())
    if group == "open":
        rows = db.scalars(query.where(Ticket.status.in_(OPEN_STATUSES))).all()
        total = len(rows)
    else:
        query = query.where(Ticket.status.not_in(OPEN_STATUSES))
        total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
        rows = db.scalars(query.offset((page - 1) * size).limit(size)).all()
    return {"items": [_resident_out(row) for row in rows], "total": total}


@router.get("/board")
def board(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(_scoped(db, me).order_by(Ticket.id.desc()))
    return {"status_labels": TICKET_STATUS, "items": [_resident_out(row, detail=True) for row in rows]}


@router.get("/{no}")
def get_repair(no: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    ticket = db.scalar(_scoped(db, me).where(Ticket.no == no))
    if ticket is None:
        raise HTTPException(404, "没有这张工单")
    return _resident_out(ticket, detail=True)


class RepairIn(BaseModel):
    category: str
    urgency: str
    title: str
    description: str = Field(max_length=tickets.DESCRIPTION_MAX)
    photo_ids: list[int] = Field(default_factory=list, max_length=REPAIR_PHOTOS_MAX)
    idempotency_key: str = Field(min_length=1, max_length=64)


@router.post("", status_code=201)
def submit_repair(body: RepairIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    description = body.description.strip()
    if not description:
        raise HTTPException(400, "请填写具体位置和问题描述")
    scope = dict(agent="resident", resident_id=me.id, tool=f"repair:{me.house_id}", key=body.idempotency_key)
    existing = select(IdempotencyRecord).filter_by(**scope)
    record = db.scalar(existing)
    if record is None:
        record = IdempotencyRecord(**scope)
        db.add(record)
        try:
            # 占键、建工单和挂照片在同一事务中，任一步失败都能用原键重试。
            db.flush()
        except IntegrityError:
            db.rollback()
            record = db.scalar(existing)
            if record is None:
                raise
        else:
            ticket = tickets.create_resident_ticket(
                db,
                resident_id=me.id,
                house_id=me.house_id,
                category=body.category,
                urgency=body.urgency,
                title=body.title,
                description=description,
                photos=body.photo_ids,
                source="manual",
            )
            record.result = {"no": ticket.no}
            db.commit()
            return _resident_out(ticket, detail=True)
    if not record.result:
        raise HTTPException(409, "报修正在提交，请稍后查看我的报修")
    return get_repair(record.result["no"], me, db)
