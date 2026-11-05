"""AI 相册（A，D-101）：找到居民的相册、家庭空间、登记照片（读 EXIF 拍摄时间、生成缩略图）。"""

import io
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.album import Album, AlbumPhoto
from ..models.houses import Resident
from ..models.storage import StoredFile
from ..rules.album import PHOTO_TYPES, QUOTA_BYTES, QUOTA_WARN_PERCENT, THUMB_SHORT_SIDE
from ..services.household import group_of
from ..services.storage import reject
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

BUCKET = BUCKETS["album"]
EARLIEST = datetime(1900, 1, 1, tzinfo=UTC).replace(tzinfo=None)  # 比这还早的拍摄时间是相机没设时间
# EXIF 里的拍摄时间：DateTimeOriginal、DateTimeDigitized（在 Exif 子目录 0x8769 里），时区 OffsetTimeOriginal
EXIF_IFD, TAKEN_TAGS, OFFSET_TAG = 0x8769, (36867, 36868), 36881
ORIENTATION_TAG = 0x0112


def uploader_of(resident: Resident) -> str:
    return f"resident:{resident.id}"


def album_of(db: Session, resident: Resident) -> Album:
    """居民所在住户组的相册，组里第一次有人打开时建。"""
    household = group_of(resident)
    album = db.scalar(select(Album).where(Album.house_id == resident.house_id, Album.household == household))
    if album is None:
        album = Album(house_id=resident.house_id, household=household)
        db.add(album)
        db.commit()
    return album


@dataclass(frozen=True)
class Space:
    used: int
    photos: int

    @property
    def percent(self) -> int:
        return min(100, self.used * 100 // QUOTA_BYTES)

    @property
    def left(self) -> int:
        return max(0, QUOTA_BYTES - self.used)


def space_of(db: Session, album: Album) -> Space:
    used, photos = db.execute(
        select(func.coalesce(func.sum(AlbumPhoto.size + AlbumPhoto.thumb_size), 0), func.count(AlbumPhoto.id)).where(
            AlbumPhoto.album_id == album.id
        )
    ).one()
    return Space(int(used), int(photos))


def space_out(space: Space) -> dict:
    return {
        "used": space.used,
        "total": QUOTA_BYTES,
        "percent": space.percent,
        "warn": space.percent >= QUOTA_WARN_PERCENT,
        "photos": space.photos,
    }


def size_text(size: int) -> str:
    return f"{size / 1024**2:.1f} MB" if size >= 1024**2 else f"{-(-size // 1024)} KB"


def check_room(db: Session, album: Album, size: int) -> None:
    """放不下这么大的照片就拒绝：申请上传时查一次，登记时再查一次（几张同时传，申请时都还放得下）。"""
    space = space_of(db, album)
    if size > space.left:
        raise HTTPException(
            400,
            f"家庭空间满了：每户 {QUOTA_BYTES // 1024**3} GB，只剩 {size_text(space.left)}，这张有 {size_text(size)}",
        )


def check_type(content_type: str) -> None:
    if content_type not in PHOTO_TYPES:
        raise HTTPException(400, f"只能上传{'、'.join(PHOTO_TYPES.values())}格式的照片")


def taken_at_of(image: Image.Image) -> datetime | None:
    """EXIF 拍摄时间转成 UTC。照片里没写时区（OffsetTimeOriginal）的按北京时间算；读不出、明显不对的当没有。"""
    exif = image.getexif().get_ifd(EXIF_IFD)
    for tag in TAKEN_TAGS:
        text = str(exif.get(tag) or "").strip("\x00 ")
        zone = str(exif.get(OFFSET_TAG) or "").strip("\x00 ") or "+08:00"
        try:
            taken = datetime.strptime(f"{text} {zone}", "%Y:%m:%d %H:%M:%S %z").astimezone(UTC).replace(tzinfo=None)
        except ValueError:
            continue
        if EARLIEST <= taken <= utcnow() + timedelta(days=1):
            return taken
    return None


def upright_size(image: Image.Image) -> tuple[int, int]:
    """按 EXIF 方向转正后的宽高：方向是 5～8（手机竖着拍）时宽高对调。只读文件头，不解码像素。"""
    width, height = image.size
    return (height, width) if image.getexif().get(ORIENTATION_TAG) in (5, 6, 7, 8) else (width, height)


def thumbnail(image: Image.Image) -> bytes:
    """按 EXIF 方向转正，短边缩到 THUMB_SHORT_SIDE 的 JPEG。"""
    image.draft("RGB", (THUMB_SHORT_SIDE, THUMB_SHORT_SIDE))  # JPEG 解码时就按 1/2、1/4、1/8 先缩，大图省内存和时间
    upright = ImageOps.exif_transpose(image)
    scale = THUMB_SHORT_SIDE / min(upright.size)
    if scale < 1:
        upright = upright.resize(
            (round(upright.width * scale), round(upright.height * scale)), Image.Resampling.LANCZOS
        )
    if upright.mode != "RGB":
        background = Image.new("RGB", upright.size, "white")  # 透明的 PNG、WebP 垫白底
        background.paste(upright, mask=upright.convert("RGBA").getchannel("A"))
        upright = background
    out = io.BytesIO()
    upright.save(out, "JPEG", quality=82, optimize=True)
    return out.getvalue()


def register(db: Session, resident: Resident, album: Album, f: StoredFile) -> AlbumPhoto:
    """把传完、校验过的原图登记成相册照片。同一个文件重复登记（断网重试）返回同一张。"""
    photo = db.scalar(select(AlbumPhoto).where(AlbumPhoto.file_id == f.id))
    if photo is not None:
        return photo
    check_room(db, album, f.size)
    data = client.read(BUCKET, f.key)
    try:
        with Image.open(io.BytesIO(data)) as image:
            width, height = upright_size(image)  # 要在 thumbnail 缩小解码之前读
            taken_at = taken_at_of(image)
            thumb = thumbnail(image)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as e:
        reject(db, f)
        raise HTTPException(400, f"「{f.filename}」打不开，可能已损坏，已删除，请换一张") from e
    check_room(db, album, f.size + len(thumb))
    thumb_key = f.key.rsplit(".", 1)[0] + "_thumb.jpg"
    client.put_bytes(BUCKET, thumb_key, thumb, "image/jpeg")
    photo = AlbumPhoto(
        album_id=album.id,
        file_id=f.id,
        thumb_key=thumb_key,
        thumb_size=len(thumb),
        size=f.size,
        width=width,
        height=height,
        taken_at=taken_at,
        sort_at=taken_at or utcnow(),
        uploader_id=resident.id,
        uploader_name=resident.name,
    )
    db.add(photo)
    db.commit()
    return photo
