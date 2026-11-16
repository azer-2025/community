"""接单赚钱接口（D-124、D-140、D-144、D-149，docs/rules/opc.md）：居民端「OPC」页的「接单赚钱」「技能培训」两栏，后台「接单手艺人」页。

找人帮忙（需求广场）的发、接、私信、解决还是 /api/community/posts?kind=help 那一套，这里不重复。

手艺人自己传主页照片（D-149，和邻里社区发帖一样直传）：`POST /api/opc/uploads` 申请直传 → 浏览器直传 →
`POST /api/opc/photos` 确认并压好（先是草稿）→ `PUT /api/opc/studio` 带上 photos 里的编号挂到主页上、按顺序排好。
"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident, require
from ..models.houses import Resident
from ..models.opc import OpcStudio
from ..models.staff import Staff
from ..rules.opc import (
    AVAILABLE_MAX,
    CERTS_MAX,
    FIELDS,
    INTRO_MAX,
    NAME_MAX,
    PHOTO_KINDS,
    PHOTO_MAX_MB,
    PINNED_MAX,
    SCOPES,
    SERVICE_NAME_MAX,
    SERVICE_PRICE_MAX,
    SERVICES_MAX,
    STUDIO_STATUS,
    TAG_MAX,
    TAGS_MAX,
    WORKS_MAX,
    YEARS_MAX,
)
from ..serial import opc as out
from ..services import opc
from ..services.storage import start_upload
from ..timeutil import utcnow

router = APIRouter(prefix="/api/opc", tags=["接单赚钱"])
operators = require("cs", "manager")  # 物业客服、物业管家做社区运营（admin 总是放行）


@router.get("/meta")
def meta(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一栏顶上的数、手艺分类、各项上限，以及我的主页（没开过是 null）。"""
    now = utcnow()
    mine = opc.studio_of(db, me.id)
    studio = out.studios_out(db, [mine], now, full=True)[0] if mine else None
    db.commit()  # 第一次出现的居民建了社区资料
    return {
        "overview": opc.overview(db, now),
        "fields": FIELDS,
        "status": STUDIO_STATUS,
        "scopes": SCOPES,
        "photo_kinds": PHOTO_KINDS,
        "limits": {
            "name": NAME_MAX,
            "intro": INTRO_MAX,
            "available": AVAILABLE_MAX,
            "services": SERVICES_MAX,
            "service_name": SERVICE_NAME_MAX,
            "service_price": SERVICE_PRICE_MAX,
            "tags": TAGS_MAX,
            "tag": TAG_MAX,
            "works": WORKS_MAX,
            "certs": CERTS_MAX,
            "years": YEARS_MAX,
            "photo_mb": PHOTO_MAX_MB,
        },
        "mine": studio,
    }


@router.get("/studios")
def list_studios(field: str = "", _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """已上线的手艺人，推荐的在最前。"""
    items = out.studios_out(db, opc.studios(db, field), utcnow())
    db.commit()
    return items


@router.get("/studios/{studio_id}")
def get_studio(studio_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    studio = opc.get_studio(db, studio_id, me)
    item = out.studios_out(db, [studio], utcnow(), full=studio.resident_id == me.id)[0]
    db.commit()
    return item | {"mine": studio.resident_id == me.id}


class InviteIn(BaseModel):
    post_id: int


@router.post("/studios/{studio_id}/invite", status_code=204)
def invite(studio_id: int, body: InviteIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """邻居从手艺人主页发了需求后调：给手艺人发消息，请他来接。"""
    opc.invite(db, me, opc.get_studio(db, studio_id, me), body.post_id)


# ---- 技能培训（D-144） ----


@router.get("/courses")
def list_courses(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """全部课，开课早的在前；带名额、我报了没有、截止没有。"""
    return out.courses_out(db, opc.courses(db), me, utcnow())


@router.get("/courses/{course_id}")
def get_course(course_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return out.courses_out(db, [opc.get_course(db, course_id)], me, utcnow(), full=True)[0]


@router.post("/courses/{course_id}/enroll")
def enroll(course_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """报名（学费开课当天现场交），返回这门课的最新样子。"""
    course = opc.get_course(db, course_id)
    now = utcnow()
    opc.enroll(db, me, course, now)
    return out.courses_out(db, [course], me, now, full=True)[0]


@router.delete("/courses/{course_id}/enroll")
def cancel_enroll(course_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    course = opc.get_course(db, course_id)
    now = utcnow()
    opc.cancel_enroll(db, me, course, now)
    return out.courses_out(db, [course], me, now, full=True)[0]


class ServiceIn(BaseModel):
    name: str = ""
    price: str = ""


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张主页照片（格式、大小在这一步查）。"""
    return start_upload(db, opc.SERVICE, body.filename, body.content_type, body.size, opc.uploader_of(me))


class PhotoIn(BaseModel):
    file_id: int
    kind: Literal["avatar", "work", "cert"]


@router.post("/photos")
def add_photo(body: PhotoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """传完确认：压成大图和缩略图，先存成草稿，返回编号和只给本人看的临时链接；提交主页时带上编号才算用上。"""
    row = opc.add_photo(db, me, body.file_id, body.kind)
    return out.photos_out(db, [row])[0] | {"kind": row.kind}


@router.delete("/photos/{photo_id}", status_code=204)
def drop_photo(photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删一张还没提交的草稿照片（传错了）。已经在主页上的，表单里去掉再提交。"""
    opc.drop_photo(db, me, photo_id)


class PhotosIn(BaseModel):
    avatar: int | None = Field(default=None, description="本人照片的编号，不要就空")
    works: list[int] = Field(default_factory=list, description="作品照片编号，按展示顺序")
    certs: list[int] = Field(default_factory=list, description="资质证书照片编号")


class StudioIn(BaseModel):
    name: str
    field: str
    intro: str
    available: str = ""
    services: list[ServiceIn] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    years: int | None = Field(default=None, description="从业年限，不填就空")
    scopes: list[str] = Field(default_factory=list, description="服务范围：rules.SCOPES 的键")
    photos: PhotosIn | None = Field(default=None, description="主页挂哪些照片；不带 = 照片不动")


@router.put("/studio")
def save_studio(body: StudioIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """开主页或改我的主页，提交后是「审核中」；已上线的只删照片、调作品顺序的不用重新审核（D-149）。"""
    p = body.photos
    studio = opc.save_studio(
        db,
        me,
        name=body.name,
        field=body.field,
        intro=body.intro,
        available=body.available,
        services=[s.model_dump() for s in body.services],
        tags=body.tags,
        years=body.years,
        scopes=body.scopes,
        pick=opc.PhotoPick(p.avatar, p.works, p.certs) if p is not None else None,
    )
    item = out.studios_out(db, [studio], utcnow(), full=True)[0]
    db.commit()
    return item


# ---- 后台：接单手艺人 ----


def _admin_item(db: Session, s: OpcStudio) -> dict:
    return out.studios_out(db, [s], utcnow(), full=True)[0] | {
        "resident": {"name": s.owner.name, "house": s.owner.house.label}
    }


def _studio(db: Session, studio_id: int) -> OpcStudio:
    studio = db.get(OpcStudio, studio_id)
    if studio is None:
        raise HTTPException(404, "没有这位手艺人")
    return studio


@router.get("/admin/studios")
def admin_studios(_: Staff = Depends(operators), db: Session = Depends(get_db)):
    """全部手艺人主页，审核中的在前；带居民真名和房屋，方便核实。pinned_max：同时最多推荐几位。"""
    items = [_admin_item(db, s) for s in opc.all_studios(db)]
    db.commit()
    return {"items": items, "pinned_max": PINNED_MAX}


class ReviewIn(BaseModel):
    approve: bool
    reason: str = ""


@router.post("/admin/studios/{studio_id}/review")
def admin_review(studio_id: int, body: ReviewIn, staff: Staff = Depends(operators), db: Session = Depends(get_db)):
    studio = opc.review(db, staff, _studio(db, studio_id), body.approve, body.reason)
    return _admin_item(db, studio)


class PinIn(BaseModel):
    pinned: bool


@router.put("/admin/studios/{studio_id}/pin")
def admin_pin(studio_id: int, body: PinIn, _: Staff = Depends(operators), db: Session = Depends(get_db)):
    """推荐置顶开关：开了排在居民端最前面、标「推荐」。"""
    studio = opc.pin(db, _studio(db, studio_id), body.pinned)
    return _admin_item(db, studio)
