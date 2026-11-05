"""AI 相册（A，D-101）：居民端接口，用居民会话令牌。同一个住户组看到同一本相册，别的组、别的户看不到（D-109）。

上传一张照片三步：`POST /api/album/uploads` 申请直传表单（查格式、家庭空间）→ 浏览器直传对象存储 →
`POST /api/album/photos` 登记（核对文件、读 EXIF 拍摄时间、生成缩略图）。
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.album import AlbumPhoto
from ..models.houses import House, Resident
from ..models.storage import StoredFile
from ..rules.album import PAGE_SIZE, PHOTO_MAX_MB, PHOTO_TYPES, QUOTA_WARN_PERCENT, UPLOAD_BATCH_MAX
from ..serial.album import photo_detail, photo_out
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
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """时间线：新的在前。按 (排序时间, id) 翻页，往下翻多少页都一样快，翻页时新传的照片不会让列表错位。"""
    query = select(AlbumPhoto).where(AlbumPhoto.album_id == album_of(db, me).id)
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
    return photo_detail(photo, db.get(StoredFile, photo.file_id))
