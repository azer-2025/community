from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import require
from ..models.notices import Notice, Signup
from ..models.staff import Staff
from ..serial.notices import notice_out
from ..services import photos as photo_svc
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/notices", tags=["通知与活动"])
managers = require("manager")


class NoticeIn(BaseModel):
    kind: str = Field(pattern="^(notice|activity)$")
    title: str = Field(min_length=2, max_length=100)
    body: str = ""
    place: str = ""
    start_at: datetime | None = None
    end_at: datetime | None = None
    capacity: int = 0
    published: bool = False
    photos: list[str] = []


def _naive_utc(value: datetime | None) -> datetime | None:
    """前端传带时区的 ISO 时间，统一转成库里存的 UTC。"""
    if value and value.tzinfo:
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


def _apply(notice: Notice, body: NoticeIn) -> None:
    if body.kind == "activity" and not body.start_at:
        raise HTTPException(400, "活动需要填写开始时间")
    data = body.model_dump()
    data["start_at"], data["end_at"] = _naive_utc(body.start_at), _naive_utc(body.end_at)
    for key, value in data.items():
        setattr(notice, key, value)


def _property_notice(db: Session, notice_id: int) -> Notice:
    """物业后台只管理自己发的通知 / 活动；商家活动由商户端维护，不能在这里改或删。"""
    notice = db.get(Notice, notice_id)
    if not notice or notice.shop_activity_id is not None:
        raise HTTPException(404, "不存在")
    return notice


@router.get("")
def list_notices(kind: str = "", db: Session = Depends(get_db), _: Staff = Depends(managers)):
    stmt = (
        select(Notice)
        .options(selectinload(Notice.signups))
        .where(Notice.shop_activity_id.is_(None))
        .order_by(Notice.id.desc())
    )
    if kind:
        stmt = stmt.where(Notice.kind == kind)
    return [notice_out(n) for n in db.scalars(stmt).all()]


@router.get("/{notice_id}")
def get_notice(notice_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    return notice_out(_property_notice(db, notice_id), detail=True)


@router.post("/uploads")
async def upload_cover(file: UploadFile = File(...), db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """上传活动封面（管家）：返回可直接放进 photos 的 URL。"""
    data = await file.read()
    if not data:
        raise HTTPException(400, "文件是空的")
    photo = photo_svc.from_bytes(db, "community", data, file.filename or "cover", uploader="staff")
    urls = photo_svc.links(db, "community", [photo.file_id])
    return {"url": urls[0] if urls else "", "file_id": photo.file_id}


@router.get("/{notice_id}/signups")
def list_signups(notice_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """物业看报名名单：谁、什么时候报的。手机号只给后四位。"""
    _property_notice(db, notice_id)
    rows = db.scalars(
        select(Signup)
        .options(selectinload(Signup.resident))
        .where(Signup.notice_id == notice_id)
        .order_by(Signup.created_at, Signup.id)
    ).all()
    return [
        {
            "waitlisted": r.waitlisted,
            "resident_id": r.resident_id,
            "name": r.resident.name if r.resident else "",
            "phone_tail": (r.resident.phone or "")[-4:] if r.resident else "",
            "at": iso(r.created_at),
            "checked_in_at": iso(r.checked_in_at) if r.checked_in_at else None,
        }
        for r in rows
    ]


def _checkin_activity(db: Session, notice_id: int) -> None:
    activity = db.get(Notice, notice_id, with_for_update=True)
    if not activity or activity.kind != "activity" or not activity.published or activity.shop_activity_id is not None:
        raise HTTPException(409, "仅已发布的活动可核销")


@router.post("/{notice_id}/checkin_code")
def checkin_code(
    notice_id: int,
    body: dict,
    db: Session = Depends(get_db),
    _: Staff = Depends(managers),
):
    """现场核销（D-319）：居民报名后拿到 6 位签到码，管家输码即签到。"""
    code = str(body.get("code") or "").strip()
    if not code.isdigit():
        raise HTTPException(400, "签到码是 6 位数字")
    _checkin_activity(db, notice_id)
    row = db.get(Signup, int(code), with_for_update=True)
    if row is None or row.notice_id != notice_id:
        raise HTTPException(404, "这个签到码不存在")
    if row.waitlisted:
        raise HTTPException(409, "候补还没有转正")
    if row.checked_in_at is None:
        row.checked_in_at = utcnow()
        db.commit()
    return {"ok": True, "resident_id": row.resident_id, "at": row.checked_in_at}


@router.post("/{notice_id}/signups/{resident_id}/checkin")
def checkin(notice_id: int, resident_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    """现场核销：把某个居民的报名标成已签到（重复点不改时间）。"""
    _checkin_activity(db, notice_id)
    row = db.scalar(
        select(Signup).where(Signup.notice_id == notice_id, Signup.resident_id == resident_id).with_for_update()
    )
    if row is None:
        raise HTTPException(404, "这个人没报名")
    if row.waitlisted:
        raise HTTPException(409, "候补还没有转正")
    if row.checked_in_at is None:
        row.checked_in_at = utcnow()
        db.commit()
    return {"resident_id": resident_id, "checked_in_at": iso(row.checked_in_at)}


@router.post("")
def add_notice(body: NoticeIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    notice = Notice()
    _apply(notice, body)
    db.add(notice)
    db.commit()
    return notice_out(notice, detail=True)


@router.put("/{notice_id}")
def update_notice(notice_id: int, body: NoticeIn, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    notice = _property_notice(db, notice_id)
    _apply(notice, body)
    db.commit()
    return notice_out(notice, detail=True)


@router.delete("/{notice_id}")
def delete_notice(notice_id: int, db: Session = Depends(get_db), _: Staff = Depends(managers)):
    notice = _property_notice(db, notice_id)
    if notice.signups:
        raise HTTPException(400, "已有居民报名，不能删除；可改为不发布")
    db.delete(notice)
    db.commit()
    return {"ok": True}
