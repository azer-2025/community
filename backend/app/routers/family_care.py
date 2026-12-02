"""家庭守护居民端、值班端和试点管理。"""

from datetime import UTC
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import family_care as rules
from ..services import family_care as svc


def private_response(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Authorization"


router = APIRouter(prefix="/api/family-care", tags=["家庭守护"], dependencies=[Depends(private_response)])
duty_role = require("duty")
admin_role = require()


class PilotIn(BaseModel):
    enabled: bool
    building_id: int | None = Field(default=None, gt=0)
    community: str | None = Field(default=None, max_length=80)
    service_hours: str | None = Field(default=None, min_length=1, max_length=80)
    duty_phone: str | None = Field(default=None, pattern=r"^\+?[0-9][0-9 ()-]{4,22}[0-9]$")
    duty_staff_id: int | None = Field(default=None, gt=0)
    accept_timeout_minutes: int | None = Field(default=None, ge=1, le=rules.MAX_ACCEPT_TIMEOUT_MINUTES)

    @field_validator("service_hours", mode="before")
    @classmethod
    def strip_hours(cls, value):
        return value.strip() if isinstance(value, str) else value


class DutyShiftIn(BaseModel):
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    primary_staff_id: int = Field(gt=0)
    substitute_staff_id: int | None = Field(default=None, gt=0)
    accept_timeout_minutes: int = Field(
        default=rules.PILOT_ACCEPT_TIMEOUT_MINUTES, ge=1, le=rules.MAX_ACCEPT_TIMEOUT_MINUTES
    )

    @model_validator(mode="after")
    def valid_shift(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("值班结束时间必须晚于开始时间")
        if self.substitute_staff_id == self.primary_staff_id:
            raise ValueError("当班与替班不能是同一账号")
        return self


class DutyRosterIn(BaseModel):
    shifts: list[DutyShiftIn] = Field(max_length=rules.MAX_DUTY_SHIFTS)


@router.patch("/pilot")
def configure_pilot(body: PilotIn, request: Request, admin: Staff = Depends(admin_role), db: Session = Depends(get_db)):
    if body.building_id is None and body.community is None:
        raise HTTPException(400, "请指定楼栋或当前小区")
    if body.community is not None and body.community != config.OPERATOR_COMMUNITY:
        raise HTTPException(404, "没有找到该小区")
    items = svc.configure_pilot(
        db,
        request,
        admin,
        body.building_id,
        body.enabled,
        body.service_hours,
        body.duty_phone,
        body.duty_staff_id,
        body.accept_timeout_minutes,
    )
    db.commit()
    return {"community": config.OPERATOR_COMMUNITY, "items": items}


@router.get("/pilot/{building_id}/roster")
def duty_roster(building_id: int, _: Staff = Depends(admin_role), db: Session = Depends(get_db)):
    return {"building_id": building_id, "items": svc.duty_roster(db, building_id)}


@router.put("/pilot/{building_id}/roster")
def set_duty_roster(
    building_id: int,
    body: DutyRosterIn,
    request: Request,
    admin: Staff = Depends(admin_role),
    db: Session = Depends(get_db),
):
    items = svc.set_duty_roster(db, request, admin, building_id, [shift.model_dump() for shift in body.shifts])
    db.commit()
    return {"building_id": building_id, "items": items}


class GrantIn(BaseModel):
    view_checkin: bool | None = None
    request_visit: bool | None = None
    checkin: bool | None = None
    visit_apply: bool | None = None
    medication_rate: bool | None = None
    medication_name: bool | None = None
    chronic: bool | None = None
    security: bool | None = None

    def scopes(self) -> dict[str, bool]:
        fields = self.model_dump(exclude_none=True)
        scopes = {}
        for wire, stored in rules.GRANT_FIELDS.items():
            if wire in fields and stored in fields and fields[wire] != fields[stored]:
                raise HTTPException(400, "同一项授权的两个字段值不一致")
            if wire in fields or stored in fields:
                scopes[wire] = fields.get(wire, fields.get(stored))
        return scopes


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
    result = svc.set_grant(db, me, family_id, body.scopes())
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
def duty_detail(
    visit_id: int,
    before_note: int | None = Query(None, gt=0),
    staff: Staff = Depends(duty_role),
    db: Session = Depends(get_db),
):
    result = svc.duty_detail(db, staff, visit_id, before_note)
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
