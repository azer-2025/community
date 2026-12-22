"""居民投诉建议与物业处理。"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.complaints import Complaint
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import complaints as rules
from ..services import complaints as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/complaints", tags=["投诉建议"])
staff_router = APIRouter(prefix="/staff")
property_staff = require("manager", "supervisor", "cs", "duty")


def event_out(row) -> dict:
    return {
        "id": row.id,
        "actor": row.actor,
        "status": row.status,
        "status_name": rules.STATUSES[row.status],
        "note": row.note,
        "created_at": iso(row.created_at),
    }


def complaint_out(row: Complaint, detail: bool = False, with_people: bool = False) -> dict:
    out = {
        "id": row.id,
        "no": row.no,
        "kind": row.kind,
        "kind_name": rules.KINDS[row.kind],
        "category": row.category,
        "category_name": rules.CATEGORIES[row.category],
        "title": row.title,
        "content": row.content,
        "status": row.status,
        "status_name": rules.STATUSES[row.status],
        "reply": row.reply,
        "created_at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
        "replied_at": iso(row.replied_at),
    }
    if with_people:
        out.update(
            {
                "assignee_id": row.assignee_id,
                "house": row.house.label,
                "resident": row.resident.name,
                "resident_phone": row.resident.phone,
                "reply_by": row.reply_staff.name if row.reply_staff else "",
            }
        )
    if detail:
        out["events"] = [event_out(event) for event in row.events]
    return out


class ComplaintIn(BaseModel):
    kind: str
    category: str
    title: str = Field(min_length=1, max_length=rules.TITLE_MAX)
    content: str = Field(min_length=1, max_length=rules.CONTENT_MAX)
    request_key: str = Field(min_length=1, max_length=rules.REQUEST_KEY_MAX)


class ReplyIn(BaseModel):
    assignee_id: int | None = None
    status: str
    note: str = Field(default="", max_length=rules.REPLY_MAX)


@router.get("")
def list_mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return {
        "kinds": rules.KINDS,
        "categories": rules.CATEGORIES,
        "statuses": rules.STATUSES,
        "items": [complaint_out(row) for row in svc.list_mine(db, me)],
    }


@router.post("", status_code=201)
def create(body: ComplaintIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return complaint_out(svc.create(db, me, **body.model_dump()), detail=True)


@router.get("/case/{complaint_id}")
def detail(complaint_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return complaint_out(svc.owned(db, me, complaint_id), detail=True)


@staff_router.get("")
def staff_list(
    status: str = "",
    db: Session = Depends(get_db),
    _: Staff = Depends(property_staff),
):
    return {
        "statuses": rules.STATUSES,
        "transitions": rules.TRANSITIONS,
        "kinds": rules.KINDS,
        "categories": rules.CATEGORIES,
        "items": [complaint_out(row, with_people=True) for row in svc.list_staff(db, status)],
    }


@staff_router.get("/{complaint_id}")
def staff_detail(
    complaint_id: int,
    db: Session = Depends(get_db),
    _: Staff = Depends(property_staff),
):
    return complaint_out(svc.case_of(db, complaint_id), detail=True, with_people=True)


@staff_router.post("/{complaint_id}/reply")
def staff_reply(
    complaint_id: int,
    body: ReplyIn,
    db: Session = Depends(get_db),
    staff: Staff = Depends(property_staff),
):
    row = svc.case_of(db, complaint_id)
    if body.assignee_id is not None:
        target = db.get(Staff, body.assignee_id)
        if (
            not target
            or not target.active
            or target.role not in ("manager", "supervisor", "cs", "duty")
            or body.status != "processing"
        ):
            raise HTTPException(400, "请选择有效的物业处理人")
        row.assignee_id = target.id
        body.note = "物业已分派处理 " + body.note
    row = svc.handle(db, row, staff, status=body.status, note=body.note)
    db.commit()
    return complaint_out(row, detail=True, with_people=True)


router.include_router(staff_router)
