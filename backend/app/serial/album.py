from ..models.album import AlbumFace, AlbumPerson, AlbumPhoto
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
