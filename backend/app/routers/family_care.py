"""家庭守护居民端和演练值班端。"""

from datetime import UTC
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import family_care as rules
from ..services import family_care as svc

DEV_ONLY = True


def private_response(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Authorization"


router = APIRouter(prefix="/api/family-care", tags=["家庭守护演练"], dependencies=[Depends(private_response)])
duty_role = require("duty")


class GrantIn(BaseModel):
    view_checkin: bool | None = None
    request_visit: bool | None = None


class VisitIn(BaseModel):
    request_key: UUID
    explanation: str = Field(min_length=1, max_length=rules.NOTE_MAX)


class VisitStatusIn(BaseModel):
    state: Literal["assigned", "processing", "done"]
    outcome: Literal["", "safe", "no_answer", "referred"] = ""
    handoff: str = Field("", max_length=rules.NOTE_MAX)
    reported_at: AwareDatetime | None = None


@router.get("/home")
def home(
    focus: int | None = Query(None, gt=0), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    result = svc.home(db, me, focus)
    db.commit()
    return result


@router.post("/checkin")
def checkin(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    result = svc.checkin(db, me)
    db.commit()
    return result


@router.patch("/grants/{family_id}")
def grant(family_id: int, body: GrantIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    result = svc.set_grant(db, me, family_id, body.view_checkin, body.request_visit)
    db.commit()
    return result


@router.get("/access")
def access(
    before: int | None = Query(None, gt=0), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return svc.access_records(db, me, before)


@router.post("/elders/{elder_id}/visits")
def visit(elder_id: int, body: VisitIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    if not body.explanation.strip():
        raise HTTPException(400, "请填写联系不上老人的原因")
    result = svc.submit_visit(db, me, elder_id, str(body.request_key), body.explanation)
    db.commit()
    return result


@router.get("/visits/{visit_id}")
def get_visit(visit_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return svc.get_family_visit(db, me, visit_id)


@router.get("/duty")
def duty(staff: Staff = Depends(duty_role), db: Session = Depends(get_db)):
    return svc.duty_queue(db, staff)


@router.get("/duty/visits/{visit_id}")
def duty_detail(visit_id: int, staff: Staff = Depends(duty_role), db: Session = Depends(get_db)):
    result = svc.duty_detail(db, staff, visit_id)
    db.commit()
    return result


@router.patch("/duty/visits/{visit_id}")
def status(visit_id: int, body: VisitStatusIn, staff: Staff = Depends(duty_role), db: Session = Depends(get_db)):
    handoff = body.handoff.strip()
    if body.state == "done" and not body.outcome:
        raise HTTPException(400, "请先选择回执结果")
    if body.outcome == "referred" and not handoff:
        raise HTTPException(400, "请简短记录应急交接去向")
    if (body.state != "done" and body.outcome) or (handoff and body.outcome != "referred"):
        raise HTTPException(400, "请按回执结果填写")
    at = body.reported_at.astimezone(UTC).replace(tzinfo=None) if body.reported_at else None
    result = svc.transition(db, staff, visit_id, body.state, body.outcome, handoff, at)
    db.commit()
    return result
