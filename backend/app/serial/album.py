from datetime import timedelta

from ..models.album import AlbumExport, AlbumFace, AlbumFix, AlbumPerson, AlbumPhoto, AlbumVideo
from ..models.storage import StoredFile
from ..rules.album import FIX_KINDS, FIX_STATUS, MUSIC, TRASH_KEEP_DAYS, VIDEO_STATUS
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, cn_iso, cn_today, utcnow

BUCKET = BUCKETS["album"]
THUMB_LINK_EXPIRES = 3600  # 时间线停留久了往回翻，缩略图链接也还能用；原图链接按默认 10 分钟


def photo_out(p: AlbumPhoto) -> dict:
    """时间线里的一张：缩略图、拍摄时间（没有就是 null）、按北京时间的月份（有拍摄时间按拍摄，没有按上传）。"""
    return {
        "id": p.id,
        "thumb": client.temp_link(BUCKET, p.thumb_key, THUMB_LINK_EXPIRES),
        "taken_at": cn_iso(p.taken_at),
        "uploaded_at": cn_iso(p.created_at),
        "month": f"{cn_date(p.sort_at):%Y-%m}",
        "width": p.width,
        "height": p.height,
    }


def photo_detail(p: AlbumPhoto, f: StoredFile) -> dict:
    return {
        **photo_out(p),
        "url": client.temp_link(BUCKET, f.key),
        "uploader": p.uploader_name,
        "size": p.size,
    }


def person_out(
    p: AlbumPerson, photos: int, cover: AlbumFace | None, cover_photo: AlbumPhoto | None, me_id: int
) -> dict:
    """人物：头像用封面那张照片的缩略图，前端按 face 的位置裁出脸（不另存人脸小图）。"""
    return {
        "id": p.id,
        "name": p.name,
        "photos": photos,
        "is_me": p.resident_id == me_id,
        "marked": p.resident_id is not None,  # 有家人标了「这是我」
        "cover": cover_photo
        and cover
        and {
            "thumb": client.temp_link(BUCKET, cover_photo.thumb_key, THUMB_LINK_EXPIRES),
            "face": [cover.x, cover.y, cover.w, cover.h],
            "ratio": round(cover_photo.width / cover_photo.height, 4),  # 宽 / 高，前端裁头像要用
        },
    }


def trash_out(p: AlbumPhoto, deleted_by: str, can_restore: bool) -> dict:
    """回收站里的一张：谁删的、什么时候删的、还剩几天彻底删掉（按北京日期算）。"""
    gone = cn_date(p.deleted_at + timedelta(days=TRASH_KEEP_DAYS))  # type: ignore[operator]
    return {
        **photo_out(p),
        "deleted_at": cn_iso(p.deleted_at),
        "deleted_by": deleted_by,
        "days_left": max((gone - cn_today()).days, 0),
        "can_restore": can_restore,
    }


def fix_out(fix: AlbumFix, source: dict | None, result: dict | None, pay: dict | None) -> dict:
    return {
        "id": fix.id,
        "kind": fix.kind,
        "kind_name": FIX_KINDS.get(fix.kind, fix.kind),
        "status": fix.status,
        "status_name": FIX_STATUS.get(fix.status, fix.status),
        "free": fix.free,
        "error": fix.error,
        "source": source,
        "result": result,
        "pay": pay,
        "created_at": cn_iso(fix.created_at),
        "done_at": cn_iso(fix.done_at),
    }


def video_out(v: AlbumVideo, ahead: int, can_delete: bool) -> dict:
    """回忆视频：做好了才有播放和封面链接；分享链接过期了 share.expired=true（A5-33）。"""
    done = v.status == "done"
    share = None
    if v.share_token:
        expired = v.share_expires_at is None or v.share_expires_at <= utcnow()
        share = {
            "token": v.share_token,
            "path": f"/api/album/share/{v.share_token}",
            "expires_at": cn_iso(v.share_expires_at),
            "expired": expired,
        }
    return {
        "id": v.id,
        "title": v.title,
        "year": v.year,
        "music": v.music,
        "music_name": MUSIC.get(v.music, v.music),
        "photo_count": len(v.photo_ids),
        "status": v.status,
        "status_name": VIDEO_STATUS.get(v.status, v.status),
        "ahead": ahead,
        "by": v.resident_name,
        "error": v.error,
        "seconds": v.seconds,
        "size": v.size,
        "url": client.temp_link(BUCKET, v.file_key, THUMB_LINK_EXPIRES) if done and v.file_key else None,
        "cover": client.temp_link(BUCKET, v.cover_key, THUMB_LINK_EXPIRES) if done and v.cover_key else None,
        "created_at": cn_iso(v.created_at),
        "done_at": cn_iso(v.done_at),
        "share": share,
        "can_delete": can_delete,
    }


def export_out(e: AlbumExport, url: str | None) -> dict:
    return {
        "id": e.id,
        "status": e.status,
        "photos": e.photos,
        "size": e.size,
        "error": e.error,
        "created_at": cn_iso(e.created_at),
        "done_at": cn_iso(e.done_at),
        "expires_at": cn_iso(e.expires_at),
        "url": url,
    }
