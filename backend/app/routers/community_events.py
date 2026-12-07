"""社区活动接口（D-249，docs/design/community-v5-contract.md）：列表、详情、报名、候补、取消、核销。

报名是**真占名额**的：`services/community_events.signup` 用原子更新，满员自动进候补。
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.community import CommunityEventSignup
from ..models.houses import Resident
from ..rules import community as rules
from ..services import community_events as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/community/events", tags=["社区活动"])


class CreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=rules.EVENT_TITLE_MAX)
    body: str = ""
    place: str = Field("", max_length=rules.EVENT_PLACE_MAX)
    starts_at: datetime
    ends_at: datetime
    capacity: int = Field(0, ge=0, le=500)
    organizer_type: str = "committee"
    organizer_id: int = 0
    publish: bool = True


class SignupIn(BaseModel):
    companions: int = Field(0, ge=0, le=5)
    phone: str = Field("", max_length=20)


class CheckinIn(BaseModel):
    resident_id: int


def out(event) -> dict:
    return {
        "id": event.id,
        "title": event.title,
        "body": event.body,
        "place": event.place,
        "starts_at": iso(event.starts_at),
        "ends_at": iso(event.ends_at),
        "capacity": event.capacity,
        "joined": event.joined,
        "status": event.status,
        "status_name": rules.EVENT_STATUS.get(event.status, event.status),
        "organizer_type": event.organizer_type,
        "organizer_name": rules.EVENT_ORGANIZERS.get(event.organizer_type, ""),
    }


def signup_out(row: CommunityEventSignup) -> dict:
    return {
        "resident_id": row.resident_id,
        "status": row.status,
        "status_name": rules.SIGNUP_STATUS.get(row.status, row.status),
        "companions": row.companions,
        "at": iso(row.created_at),
    }


@router.get("")
def list_events(before: datetime | None = None, db: Session = Depends(get_db)):
    return [out(e) for e in svc.list_events(db, before=before)]


@router.post("")
def create(
    body: CreateIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """发布活动。一期没有运营后台，先允许居民发起（主办方记 committee），后续接物业/商户身份。"""
    event = svc.create(
        db,
        me,
        title=body.title,
        body=body.body,
        place=body.place,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
        capacity=body.capacity,
        organizer_type=body.organizer_type,
        organizer_id=body.organizer_id,
        publish=body.publish,
    )
    return out(event)


@router.get("/{event_id}")
def detail(event_id: int, db: Session = Depends(get_db)):
    event = svc._get(db, event_id)
    data = out(event)
    data["signups"] = [signup_out(r) for r in svc.signups_of(db, event_id)]
    return data


@router.post("/{event_id}/signup")
def signup(
    event_id: int,
    body: SignupIn | None = None,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """报名。有名额直接占，满了进候补；重复报名返回 already=true。"""
    payload = body or SignupIn()
    result = svc.signup(db, me, event_id, companions=payload.companions, phone=payload.phone)
    return {**result, "message": "已进候补" if result["status"] == "waitlist" else "报名成功"}


@router.delete("/{event_id}/signup")
def cancel(event_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """取消报名：让出名额，候补第一位自动转正。"""
    return svc.cancel(db, me, event_id)


@router.post("/{event_id}/checkin")
def checkin(event_id: int, body: CheckinIn, db: Session = Depends(get_db)):
    """主办方核销：把已报名改成已签到。"""
    row = svc.checkin(db, event_id, body.resident_id)
    return signup_out(row)
