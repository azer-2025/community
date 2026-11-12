"""居民发的照片（邻里社区、附近商圈共用，D-118）：直传原图 → 转正、压成长边 1600 的 WebP 大图和缩略图 → 给前端临时链接。

原图手机拍的动辄几 MB，测试服务器出网只有 1 Mbps：详情页看大图、列表看缩略图，原图留着不外发。
"""

import io
from dataclasses import dataclass

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from ..models.storage import UPLOAD_DONE, StoredFile
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from .storage import finish_upload

LARGE_SIDE = 1600  # 详情页大图长边：3 倍屏手机宽 1170 也够
THUMB_SIDE = 540  # 双列瀑布流一格约 180 点宽，3 倍屏 540
QUALITY = 80
LINK_SECONDS = 6 * 3600  # 列表停留久了图也不失效


@dataclass(frozen=True)
class Photo:
    large: StoredFile
    thumb: StoredFile
    width: int
    height: int


def _save(db: Session, service: str, image: Image.Image, side: int, name: str, uploader: str) -> StoredFile:
    copy = image.copy()
    copy.thumbnail((side, side), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    copy.save(out, "WEBP", quality=QUALITY)
    data = out.getvalue()
    f = StoredFile(
        service=service,
        key=client.new_key("image/webp"),
        filename=name,
        content_type="image/webp",
        size=len(data),
        uploader=uploader,
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    client.put_bytes(BUCKETS[service], f.key, data, "image/webp")
    db.add(f)
    db.flush()
    return f


def from_bytes(db: Session, service: str, data: bytes, name: str, uploader: str) -> Photo:
    """一张图（字节）压成大图、缩略图存进桶（不提交）。打不开的报 400。"""
    try:
        image = Image.open(io.BytesIO(data))
        image = ImageOps.exif_transpose(image)
        image.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as e:
        raise HTTPException(400, "这张照片打不开，请换一张") from e
    if image.mode != "RGB":
        background = Image.new("RGB", image.size, "white")  # 透明图垫白底
        background.paste(image, mask=image.convert("RGBA").getchannel("A"))
        image = background
    stem = name.rsplit(".", 1)[0][:60]
    large = _save(db, service, image, LARGE_SIDE, f"{stem}.webp", uploader)
    thumb = _save(db, service, image, THUMB_SIDE, f"{stem}-thumb.webp", uploader)
    width, height = image.size
    return Photo(large, thumb, width, height)


def from_upload(db: Session, service: str, file_id: int, uploader: str) -> Photo:
    """居民直传完的一张照片：核对文件，压大图和缩略图（不提交）。"""
    f = finish_upload(db, file_id, uploader, service)
    return from_bytes(db, service, client.read(BUCKETS[service], f.key), f.filename, uploader)


def link_map(db: Session, service: str, file_ids: list[int]) -> dict[int, str]:
    """一组 stored_file 的临时链接：编号 → 链接。"""
    if not file_ids:
        return {}
    files = db.query(StoredFile).filter(StoredFile.id.in_(file_ids))
    return {f.id: client.temp_link(BUCKETS[service], f.key, LINK_SECONDS) for f in files}


def links(db: Session, service: str, file_ids: list[int]) -> list[str]:
    """一组 stored_file 的临时链接，顺序不变。"""
    found = link_map(db, service, file_ids)
    return [found[i] for i in file_ids]
