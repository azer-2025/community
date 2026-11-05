from ..models.album import AlbumPhoto
from ..models.storage import StoredFile
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import cn_date, cn_iso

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
