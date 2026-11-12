"""工单照片（A3-20、A3-21，D-129）：居民直传原图 → 确认时转正、压成大图和缩略图 → 报修时挂到处理记录上。

谁能看：确认上传时只给上传的人临时链接；挂到工单上以后，由能看这张工单的接口（物业后台工单详情）给临时链接。
桶不公开，链接 rules.PHOTO_LINK_TTL 后失效，不存链接。
"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.storage import StoredFile
from ..models.tickets import TicketEvent, TicketPhoto
from ..rules.tickets import PHOTO_LINK_TTL, REPAIR_PHOTOS_MAX
from ..storage import client
from ..storage.buckets import BUCKETS
from . import photos
from .storage import finish_upload

SERVICE = "tickets"
LINK_SECONDS = int(PHOTO_LINK_TTL.total_seconds())


def register(db: Session, file_id: int, uploader: str) -> TicketPhoto:
    """确认一张传完的照片：核对文件（不是本人传的按没有处理），压大图和缩略图。重复确认返回同一张。"""
    f = finish_upload(db, file_id, uploader, SERVICE)
    photo = db.scalar(select(TicketPhoto).where(TicketPhoto.file_id == f.id))
    if photo:
        return photo
    shrunk = photos.from_bytes(db, SERVICE, client.read(BUCKETS[SERVICE], f.key), f.filename, uploader)
    photo = TicketPhoto(
        file_id=f.id,
        large_id=shrunk.large.id,
        thumb_id=shrunk.thumb.id,
        width=shrunk.width,
        height=shrunk.height,
        uploader=uploader,
    )
    db.add(photo)
    db.commit()
    return photo


def _link(f: StoredFile) -> str:
    return client.temp_link(BUCKETS[SERVICE], f.key, LINK_SECONDS)


def photo_out(photo: TicketPhoto) -> dict:
    """给有权看的人：缩略图、大图的临时链接。id 是原图的 file_id，和报修时传的一样。"""
    return {
        "id": photo.file_id,
        "thumb": _link(photo.thumb),
        "url": _link(photo.large),
        "width": photo.width,
        "height": photo.height,
    }


def attach(db: Session, event: TicketEvent, file_ids: list[int], uploader: str) -> None:
    """把居民传好的照片挂到处理记录上（不提交）。只能用自己传的、还没用过的。"""
    if len(file_ids) > REPAIR_PHOTOS_MAX:
        raise HTTPException(400, f"照片最多 {REPAIR_PHOTOS_MAX} 张")
    if len(set(file_ids)) != len(file_ids):
        raise HTTPException(400, "同一张照片传了两次")
    found = {
        p.file_id: p
        for p in db.scalars(
            select(TicketPhoto).where(TicketPhoto.file_id.in_(file_ids), TicketPhoto.uploader == uploader)
        )
    }
    for n, file_id in enumerate(file_ids, 1):
        photo = found.get(file_id)
        if photo is None:
            raise HTTPException(400, f"第 {n} 张照片没传完或已失效，请重新上传")
        if photo.event_id is not None:
            raise HTTPException(400, f"第 {n} 张照片已经用在别的报修里了，请重新上传")
        event.photos.append(photo)
