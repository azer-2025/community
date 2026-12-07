"""AI 相册演示数据（A，D-120）：演示居民（1 栋第一位已绑定的居民）家的相册里放 24 张照片，跨 2024～2026 年，
有三个春节、中秋、旅行、生日、宠物，还有一张没有拍摄时间的黑白老照片（演示修复、上色），场景标签是编好的。

照片用居民端原型里的演示照片（docs/prototype/album/img/，Unsplash，见那边的 CREDITS.md），要写进对象存储，
所以和邻里社区一样只在测试服务器（有 DEMO_PHOTOS_DIR）灌；本地、CI 没有存储，不灌。
人物识别不替户主开：户主在相册里开启后，本地模型把这些照片识别一遍。
"""

import io
import random
from datetime import UTC, datetime

from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, REPO_DIR, has_demo_photos
from ..models.album import Album, AlbumPhoto, AlbumPhotoTag
from ..models.houses import Building, House, Resident
from ..models.storage import UPLOAD_DONE, StoredFile
from ..services import album as svc
from ..services.household import group_of
from ..storage import client

REQUIRES = ("houses",)
PHOTOS = REPO_DIR / "docs" / "prototype" / "album" / "img"
DEMO_BUILDING = "1栋"

# 文件名、拍摄时间（北京时间，空着是没有拍摄时间）、场景标签
ALBUM = [
    ("cny10", "2024-02-10 19:20", ("节日", "聚餐")),
    ("cny11", "2024-02-11 10:05", ("节日", "孩子")),
    ("wall", "2024-10-03 15:40", ("旅行",)),
    ("old-color", "2024-12-01 09:30", ("合影",)),
    ("cny1", "2025-01-28 18:10", ("节日",)),
    ("cny2", "2025-01-29 11:30", ("节日", "孩子")),
    ("cny3", "2025-01-29 16:00", ("节日", "合影")),
    ("cny4", "2025-01-30 20:15", ("节日", "孩子")),
    ("cny5", "2025-01-31 12:40", ("节日", "聚餐")),
    ("bike", "2025-04-12 08:20", ("运动",)),
    ("sea", "2025-07-20 17:30", ("旅行", "风景")),
    ("sunset", "2025-07-21 19:05", ("旅行", "风景")),
    ("splash", "2025-08-03 15:10", ("孩子", "运动")),
    ("dog2", "2025-09-14 10:00", ("宠物",)),
    ("dinner", "2025-10-06 19:00", ("聚餐", "节日")),
    ("autumn", "2025-11-02 14:20", ("风景", "花草")),
    ("cny6", "2026-02-16 18:30", ("节日", "聚餐")),
    ("cny7", "2026-02-17 09:10", ("节日", "孩子")),
    ("cny8", "2026-02-17 13:00", ("节日",)),
    ("cny9", "2026-02-18 11:45", ("节日", "合影")),
    ("bday", "2026-03-08 19:30", ("生日", "孩子")),
    ("grass", "2026-04-05 10:20", ("花草", "风景")),
    ("dog1", "2026-05-01 09:00", ("宠物",)),
    ("old-before", "", ()),
]


def _demo_resident(db: Session) -> Resident | None:
    linked = db.get(Resident, 900001)
    if linked is not None and linked.activated:
        return linked
    return db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()


def _put(db: Session, me: Resident, album_id: int, name: str, when: str, tags: tuple[str, ...], now: datetime) -> None:
    data = (PHOTOS / f"{name}.jpg").read_bytes()
    key = client.new_key("image/jpeg")
    with Image.open(io.BytesIO(data)) as img:
        width, height = img.size
        thumb = svc.thumbnail(img)
    client.put_bytes(svc.BUCKET, key, data, "image/jpeg")
    thumb_key = key.rsplit(".", 1)[0] + "_thumb.jpg"
    client.put_bytes(svc.BUCKET, thumb_key, thumb, "image/jpeg")
    f = StoredFile(
        service=svc.BUCKET.domain,
        key=key,
        filename=f"{name}.jpg",
        content_type="image/jpeg",
        size=len(data),
        uploader=f"resident:{me.id}",
        status=UPLOAD_DONE,
        done_at=now,
    )
    db.add(f)
    db.flush()
    taken = (
        datetime.strptime(when + " +0800", "%Y-%m-%d %H:%M %z").astimezone(UTC).replace(tzinfo=None) if when else None
    )
    photo = AlbumPhoto(
        album_id=album_id,
        file_id=f.id,
        thumb_key=thumb_key,
        thumb_size=len(thumb),
        size=len(data),
        width=width,
        height=height,
        taken_at=taken,
        sort_at=taken or now,
        uploader_id=me.id,
        uploader_name=me.name,
        tags_at=now,  # 标签是编好的，不再让看图模型打
        created_at=now,
    )
    db.add(photo)
    db.flush()
    db.add_all(AlbumPhotoTag(photo_id=photo.id, tag=t) for t in tags)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    if not has_demo_photos(DEMO_PHOTOS_DIR) or not PHOTOS.is_dir():
        return
    me = _demo_resident(db)
    if me is None:
        return
    household = group_of(me)
    album = db.scalar(select(Album).where(Album.house_id == me.house_id, Album.household == household))
    if album is None:
        album = Album(house_id=me.house_id, household=household)  # 不用 svc.album_of：它会提交，演示数据要一次灌完
        db.add(album)
        db.flush()
    elif db.scalar(select(AlbumPhoto.id).where(AlbumPhoto.album_id == album.id).limit(1)) is not None:
        return
    for name, when, tags in ALBUM:
        _put(db, me, album.id, name, when, tags, now)


if __name__ == "__main__":
    from ..config import DEV_MODE
    from ..db import SessionLocal
    from ..timeutil import utcnow

    if not DEV_MODE:
        raise SystemExit("仅可在开发环境生成演示数据")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
    print("AI 相册演示数据已就位")
