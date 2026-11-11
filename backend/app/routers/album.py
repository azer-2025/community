"""AI 相册（A，D-101）：居民端接口，用居民会话令牌。同一个住户组看到同一本相册，别的组、别的户看不到（D-109）。

人物识别（A3-31～A3-35）：户主在同意页开启后本机识别人脸、聚成人物，可改名、合并、「这张不是 TA」、标「这是我」、
删自己的人脸数据；户主关闭时全户清空。场景标签（A3-33）由千问看图打，时间线可按标签、人物筛。

上传一张照片三步：`POST /api/album/uploads` 申请直传表单（查格式、家庭空间）→ 浏览器直传对象存储 →
`POST /api/album/photos` 登记（核对文件、读 EXIF 拍摄时间、生成缩略图）。
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.album import AlbumFace, AlbumPerson, AlbumPhoto, AlbumPhotoTag
from ..models.houses import House, Resident
from ..models.storage import StoredFile
from ..rules import album as rules
from ..rules.album import PAGE_SIZE, PHOTO_MAX_MB, PHOTO_TYPES, QUOTA_WARN_PERCENT, UPLOAD_BATCH_MAX
from ..serial.album import person_out, photo_detail, photo_out
from ..services import album as svc
from ..services import household
from ..services.album import album_of, check_room, check_type, register, space_of, space_out, uploader_of
from ..services.storage import finish_upload, start_upload

router = APIRouter(prefix="/api/album", tags=["AI 相册"])
CURSOR_FORMAT = "%Y%m%d%H%M%S%f"  # 排序时间（UTC）到微秒 + "-" + 照片 id


@router.get("/summary")
def summary(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """相册首页顶部：哪一户、几位成员、家庭空间用量，以及上传限制（前端选照片时先拦）。"""
    album = album_of(db, me)
    members = household.members(db, me)
    return {
        "house": db.get(House, me.house_id).label,
        "household": household.GROUP_NAMES[album.household],
        "members": [r.name for r in members],
        "space": {**space_out(space_of(db, album)), "warn_percent": QUOTA_WARN_PERCENT},
        "upload": {"batch_max": UPLOAD_BATCH_MAX, "photo_max_mb": PHOTO_MAX_MB, "types": list(PHOTO_TYPES)},
    }


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张照片。格式不对、单张超过上限、家庭空间放不下都在这一步拒绝。"""
    check_type(body.content_type)
    check_room(db, album_of(db, me), body.size)
    return start_upload(db, "album", body.filename, body.content_type, body.size, uploader_of(me))


class PhotoIn(BaseModel):
    file_id: int = Field(description="POST /api/album/uploads 返回的 id，浏览器直传完成后登记")


@router.post("/photos")
def add_photo(body: PhotoIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """登记一张传完的照片：核对文件，读 EXIF 拍摄时间，生成缩略图。重复登记同一个文件返回同一张。"""
    f = finish_upload(db, body.file_id, uploader_of(me), "album")
    photo = register(db, me, album_of(db, me), f)
    return {**photo_out(photo), "space": space_out(space_of(db, album_of(db, me)))}


def parse_cursor(cursor: str) -> tuple[datetime, int]:
    sort_at, _, photo_id = cursor.partition("-")
    try:
        naive_utc = datetime.strptime(sort_at + "+0000", CURSOR_FORMAT + "%z").astimezone(UTC).replace(tzinfo=None)
        return naive_utc, int(photo_id)
    except ValueError as e:
        raise HTTPException(400, "翻页参数不对，请刷新后再试") from e


@router.get("/photos")
def list_photos(
    cursor: str = Query("", description="上一页返回的 next_cursor；第一页不传"),
    limit: int = Query(PAGE_SIZE, ge=1, le=200),
    tag: str = Query("", description="只看这个场景标签的（A3-33）"),
    person: int | None = Query(None, description="只看有这个人物的（A3-34）"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """时间线：新的在前。按 (排序时间, id) 翻页，往下翻多少页都一样快，翻页时新传的照片不会让列表错位。
    带 tag、person 就只看这个场景、这个人的照片，翻页方式一样。"""
    album = album_of(db, me)
    query = select(AlbumPhoto).where(AlbumPhoto.album_id == album.id)
    if tag:
        query = query.where(AlbumPhoto.id.in_(select(AlbumPhotoTag.photo_id).where(AlbumPhotoTag.tag == tag)))
    if person is not None:
        svc.person_of(db, album, person)
        query = query.where(AlbumPhoto.id.in_(select(AlbumFace.photo_id).where(AlbumFace.person_id == person)))
    if cursor:
        sort_at, photo_id = parse_cursor(cursor)
        query = query.where(
            or_(AlbumPhoto.sort_at < sort_at, and_(AlbumPhoto.sort_at == sort_at, AlbumPhoto.id < photo_id))
        )
    photos = list(db.scalars(query.order_by(AlbumPhoto.sort_at.desc(), AlbumPhoto.id.desc()).limit(limit + 1)))
    more = len(photos) > limit
    photos = photos[:limit]
    last = photos[-1] if more else None
    return {
        "items": [photo_out(p) for p in photos],
        "next_cursor": f"{last.sort_at:{CURSOR_FORMAT}}-{last.id}" if last else None,
    }


@router.get("/photos/{photo_id}")
def get_photo(photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """大图：原图的短时链接和照片信息。别的户的照片一律说没有。"""
    photo = db.get(AlbumPhoto, photo_id)
    if not photo or photo.album_id != album_of(db, me).id:
        raise HTTPException(404, "没有这张照片")
    people = db.execute(
        select(AlbumPerson.id, AlbumPerson.name)
        .join(AlbumFace, AlbumFace.person_id == AlbumPerson.id)
        .where(AlbumFace.photo_id == photo.id)
        .distinct()
    ).all()
    tags = db.scalars(select(AlbumPhotoTag.tag).where(AlbumPhotoTag.photo_id == photo.id)).all()
    return {
        **photo_detail(photo, db.get(StoredFile, photo.file_id)),
        "people": [{"id": pid, "name": name} for pid, name in people],
        "tags": [t for t in rules.SCENE_TAGS if t in tags],
    }


# ---- 人物识别开关（A3-31、A3-35） ----


@router.get("/face")
def face_status(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """人物识别开没开、谁开的、我能不能开关、同意页的说明、识别进度。"""
    album = album_of(db, me)
    by = db.get(Resident, album.face_by) if album.face_by else None
    return {
        "on": svc.face_on(album),
        "can_manage": svc.is_manager(me),
        "manager": rules.FACE_MANAGERS[album.household],
        "by": by.name if by else "",
        "on_at": album.face_on_at and f"{album.face_on_at:%Y-%m-%dT%H:%M:%SZ}",
        "version": rules.FACE_CONSENT_VERSION,
        "items": list(rules.FACE_CONSENT_ITEMS),
        "progress": svc.face_progress(db, album),
        "has_me": db.scalar(
            select(AlbumPerson.id).where(AlbumPerson.album_id == album.id, AlbumPerson.resident_id == me.id)
        )
        is not None,
    }


class ConsentIn(BaseModel):
    version: int = Field(description="同意时看到的说明版本，和现在的不一样要重新看")


@router.post("/face/consent")
def face_consent(body: ConsentIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """户主开启人物识别：开了就把全户已有的照片识别一遍。"""
    if body.version != rules.FACE_CONSENT_VERSION:
        raise HTTPException(409, "说明更新过了，请重新看一遍再同意")
    svc.turn_on(db, me, album_of(db, me))
    return {"on": True}


@router.delete("/face")
def face_off(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """户主关闭人物识别，全户人脸特征、人物、名字马上删掉（A3-35）。"""
    svc.turn_off(db, me, album_of(db, me))
    return {"on": False}


@router.delete("/face/me")
def face_forget_me(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """成员删自己的人脸数据：标了「这是我」的人物和它的人脸特征（A3-35）。"""
    return {"deleted": svc.forget_me(db, me, album_of(db, me))}


# ---- 人物与场景（A3-32～A3-34） ----


def _people_out(db: Session, me: Resident, rows: list[tuple[AlbumPerson, int]]) -> list[dict]:
    covers = svc.cover_faces(db, [p.id for p, _ in rows])
    return [
        person_out(p, n, covers.get(p.id), covers.get(p.id) and db.get(AlbumPhoto, covers[p.id].photo_id), me.id)
        for p, n in rows
    ]


def _require_on(db: Session, me: Resident):
    album = album_of(db, me)
    if not svc.face_on(album):
        raise HTTPException(400, f"人物识别还没开启，要{rules.FACE_MANAGERS[album.household]}在相册里开启")
    return album


@router.get("/people")
def list_people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """人物：照片多的在前。只出现过一次的放在 others（人物页收在「其他人」里）。"""
    rows = svc.people_of(db, _require_on(db, me))
    out = _people_out(db, me, rows)
    return {
        "items": [p for p in out if p["photos"] > 1 or p["name"]],
        "others": [p for p in out if p["photos"] <= 1 and not p["name"]],
    }


@router.get("/people/{person_id}")
def get_person(person_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    album = _require_on(db, me)
    person = svc.person_of(db, album, person_id)
    count = next((n for p, n in svc.people_of(db, album) if p.id == person.id), 0)
    return _people_out(db, me, [(person, count)])[0]


class PersonIn(BaseModel):
    name: str | None = Field(None, max_length=40)
    is_me: bool | None = Field(None, description="标或取消「这是我」")


@router.patch("/people/{person_id}")
def update_person(
    person_id: int, body: PersonIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """改名字（全户可见）、标「这是我」。"""
    album = _require_on(db, me)
    person = svc.person_of(db, album, person_id)
    if body.name is not None:
        svc.rename(db, person, body.name)
    if body.is_me is not None:
        svc.mark_me(db, me, album, person, body.is_me)
    return get_person(person.id, me, db)


class MergeIn(BaseModel):
    into: int = Field(description="合进哪个人物（留下的那个）")


@router.post("/people/{person_id}/merge")
def merge_person(
    person_id: int, body: MergeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """把这个人物合进 into：照片归到 into，这个人物删掉（A3-32）。"""
    album = _require_on(db, me)
    keep = svc.person_of(db, album, body.into)
    svc.merge(db, album, keep, svc.person_of(db, album, person_id))
    return get_person(keep.id, me, db)


@router.delete("/people/{person_id}/photos/{photo_id}")
def remove_from_person(
    person_id: int, photo_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """「这张不是 TA」：这张照片从人物里移出，以后不再自动归给 TA。"""
    album = _require_on(db, me)
    svc.not_this_person(db, album, svc.person_of(db, album, person_id), photo_id)
    return {"ok": True}


@router.get("/tags")
def list_tags(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """场景：有照片的标签、张数、封面（这个标签里最新传的一张），还有几张在等着打标签。"""
    album = album_of(db, me)
    waiting = db.scalar(
        select(func.count(AlbumPhoto.id)).where(AlbumPhoto.album_id == album.id, AlbumPhoto.tags_at.is_(None))
    )
    return {
        "items": [
            {"tag": t, "photos": n, "cover": photo_out(cover)["thumb"]} for t, n, cover in svc.tags_of(db, album)
        ],
        "waiting": waiting or 0,
    }
