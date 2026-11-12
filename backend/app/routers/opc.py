"""社区 OPC 接口（D-124，docs/rules/opc.md）：居民端「社区」页的「社区OPC」一栏，后台「社区OPC」页。

需求（原来的求助）的发、接、解决还是 /api/community/posts?kind=help 那一套，这里不重复。
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.opc import OpcStudio
from ..models.staff import Staff
from ..rules.opc import (
    BOOK_ACTIVE_MAX,
    BOOK_DAYS,
    CANCEL_BEFORE_MIN,
    EVENT_KINDS,
    FIELDS,
    INTRO_MAX,
    NAME_MAX,
    SERVICE_NAME_MAX,
    SERVICE_PRICE_MAX,
    SERVICES_MAX,
    SLOTS,
    SPACE_KINDS,
    STUDIO_STATUS,
    TAG_MAX,
    TAGS_MAX,
)
from ..serial import opc as out
from ..services import community, opc
from ..timeutil import cn_date, iso, utcnow

router = APIRouter(prefix="/api/opc", tags=["社区OPC"])
operators = require("cs", "manager")  # 物业客服、物业管家做社区运营（admin 总是放行）


@router.get("/meta")
def meta(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一栏顶上的数、领域、时段、各项上限，以及我的主页（没开过是 null）。"""
    now = utcnow()
    mine = opc.studio_of(db, me.id)
    studio = out.studios_out(db, [mine], now, full=True)[0] if mine else None
    db.commit()  # 第一次出现的居民建了社区资料
    return {
        "overview": opc.overview(db, now),
        "fields": FIELDS,
        "status": STUDIO_STATUS,
        "space_kinds": SPACE_KINDS,
        "slots": {k: {"name": n, "start": a, "end": b} for k, (n, a, b) in SLOTS.items()},
        "event_kinds": EVENT_KINDS,
        "limits": {
            "name": NAME_MAX,
            "intro": INTRO_MAX,
            "services": SERVICES_MAX,
            "service_name": SERVICE_NAME_MAX,
            "service_price": SERVICE_PRICE_MAX,
            "tags": TAGS_MAX,
            "tag": TAG_MAX,
            "book_days": BOOK_DAYS,
            "book_active": BOOK_ACTIVE_MAX,
            "cancel_before_min": CANCEL_BEFORE_MIN,
        },
        "mine": studio,
    }


@router.get("/studios")
def list_studios(field: str = "", _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    items = out.studios_out(db, opc.studios(db, field), utcnow())
    db.commit()
    return items


@router.get("/studios/{studio_id}")
def get_studio(studio_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    studio = opc.get_studio(db, studio_id, me)
    item = out.studios_out(db, [studio], utcnow(), full=studio.resident_id == me.id)[0]
    db.commit()
    return item | {"mine": studio.resident_id == me.id}


class ServiceIn(BaseModel):
    name: str = ""
    price: str = ""


class StudioIn(BaseModel):
    name: str
    field: str
    intro: str
    services: list[ServiceIn] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)


@router.put("/studio")
def save_studio(body: StudioIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """提交入驻或改我的主页，提交后都是「审核中」。"""
    studio = opc.save_studio(
        db,
        me,
        name=body.name,
        field=body.field,
        intro=body.intro,
        services=[s.model_dump() for s in body.services],
        tags=body.tags,
    )
    item = out.studios_out(db, [studio], utcnow(), full=True)[0]
    db.commit()
    return item


# ---- 共享空间 ----


@router.get("/spaces")
def spaces(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """每个空间能约的 BOOK_DAYS 天、每个时段的余位，加上我还没到的预约。"""
    now = utcnow()
    return {
        "spaces": out.availability_out(opc.availability(db, me, now)),
        "mine": [out.booking_out(b) for b in opc.my_bookings(db, me, now)],
    }


class BookIn(BaseModel):
    space_id: int
    day: date
    slot: str


@router.post("/bookings")
def book(body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return out.booking_out(opc.book(db, me, body.space_id, body.day, body.slot, utcnow()))


@router.delete("/bookings/{booking_id}", status_code=204)
def cancel_booking(booking_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    opc.cancel_booking(db, me, booking_id, utcnow())


# ---- 活动 ----


def _events(db: Session, me: Resident) -> list[dict]:
    rows = opc.events(db, utcnow())
    ids = [e.id for e in rows]
    return out.events_out(rows, opc.signup_counts(db, ids), opc.my_signups(db, me, ids))


@router.get("/events")
def events(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _events(db, me)


@router.post("/events/{event_id}/signup")
def signup(event_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    opc.signup(db, me, event_id, utcnow())
    return _events(db, me)


@router.delete("/events/{event_id}/signup")
def cancel_signup(event_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    opc.cancel_signup(db, me, event_id, utcnow())
    return _events(db, me)


# ---- 扶持政策 ----


@router.get("/policies")
def policies(_: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """惠民政策库里和开一人公司有关的（创业补贴、灵活就业……），点进去是惠民政策的详情页。"""
    return [out.policy_out(p) for p in opc.policies(db)]


# ---- 后台：社区OPC ----


@router.get("/admin/studios")
def admin_studios(_: Staff = Depends(operators), db: Session = Depends(get_db)):
    """全部主理人，审核中的在前；带居民真名和房屋，方便核实。"""
    rows = opc.pending_studios(db)
    items = out.studios_out(db, rows, utcnow(), full=True)
    db.commit()
    return [
        item | {"resident": {"name": s.owner.name, "house": s.owner.house.label}}
        for item, s in zip(items, rows, strict=True)
    ]


class ReviewIn(BaseModel):
    approve: bool
    reason: str = ""


@router.post("/admin/studios/{studio_id}/review")
def admin_review(studio_id: int, body: ReviewIn, staff: Staff = Depends(operators), db: Session = Depends(get_db)):
    studio = db.get(OpcStudio, studio_id)
    if studio is None:
        raise HTTPException(404, "没有这家工作室")
    opc.review(db, staff, studio, body.approve, body.reason)
    return out.studios_out(db, [studio], utcnow(), full=True)[0]


@router.get("/admin/bookings")
def admin_bookings(_: Staff = Depends(operators), db: Session = Depends(get_db)):
    """今天起 BOOK_DAYS 天的预约，前台按这个留位。"""
    today = cn_date(utcnow())
    rows = opc.bookings_on(db, [today + timedelta(days=i) for i in range(BOOK_DAYS)])
    people = community.profiles(db, [b.resident for b in rows])
    db.commit()
    return [
        out.booking_out(b)
        | {
            "resident": {
                "name": b.resident.name,
                "house": b.resident.house.label,
                "nickname": people[b.resident_id].nickname,
            }
        }
        for b in rows
    ]


@router.get("/admin/events")
def admin_events(_: Staff = Depends(operators), db: Session = Depends(get_db)):
    """还没结束的活动和报名名单。"""
    rows = opc.events(db, utcnow())
    counts = opc.signup_counts(db, [e.id for e in rows])
    return [
        out.events_out([e], counts, set())[0]
        | {
            "signups": [
                {"name": s.resident.name, "house": s.resident.house.label, "at": iso(s.created_at)}
                for s in opc.signups_of(db, e.id)
            ]
        }
        for e in rows
    ]
