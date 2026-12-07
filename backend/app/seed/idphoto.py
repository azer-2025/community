"""证件照演示作品。

已有开发库运行：``python -m app.seed.idphoto``。相册原型里的三张人物照片会写入本地对象存储。
已有作品时直接跳过。
"""

import random
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, REPO_DIR, has_demo_photos
from ..models.houses import Resident
from ..models.idphoto import IdPhotoWork
from ..models.storage import UPLOAD_DONE, StoredFile
from ..storage import client
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow

REQUIRES: tuple[str, ...] = ("houses",)
PHOTOS = REPO_DIR / "docs" / "prototype" / "album" / "img"
WORKS = (
    ("id", "one_inch", "blue", "", "f-girl.jpg", 8),
    ("id", "two_inch", "white", "", "f-grandma.jpg", 4),
    ("pro", "", "", "suit", "f-dad.jpg", 0),
)


def _resident(db: Session) -> Resident | None:
    row = db.get(Resident, 900001)
    if row is not None and row.activated:
        return row
    return db.scalar(select(Resident).where(Resident.activated).order_by(Resident.id))


def _stored(db: Session, resident: Resident, path: Path, now: datetime) -> StoredFile:
    data = path.read_bytes()
    with Image.open(path) as image:
        image.verify()
    key = client.new_key("image/jpeg")
    bucket = BUCKETS["idphoto"]
    client.put_bytes(bucket, key, data, "image/jpeg")
    row = StoredFile(
        service=bucket.domain,
        key=key,
        filename=path.name,
        content_type="image/jpeg",
        size=len(data),
        uploader=f"resident:{resident.id}",
        status=UPLOAD_DONE,
        done_at=now,
    )
    db.add(row)
    db.flush()
    return row


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    del rng
    if not has_demo_photos(DEMO_PHOTOS_DIR):
        return
    resident = _resident(db)
    if resident is None or db.scalar(select(IdPhotoWork.id).where(IdPhotoWork.resident_id == resident.id).limit(1)):
        return
    if not PHOTOS.is_dir():
        return
    for index, (kind, spec, background, outfit, filename, sheets) in enumerate(WORKS, 1):
        path = PHOTOS / filename
        if not path.is_file():
            continue
        created = now - timedelta(days=index * 4, hours=index)
        file = _stored(db, resident, path, created)
        db.add(
            IdPhotoWork(
                resident_id=resident.id,
                kind=kind,
                spec=spec,
                background=background,
                outfit=outfit,
                status="done",
                source_id=file.id,
                result_id=file.id,
                sheet_id=file.id if sheets else None,
                sheet_count=sheets,
                created_at=created,
                done_at=created + timedelta(minutes=1),
            )
        )


if __name__ == "__main__":
    from ..config import DEV_MODE
    from ..db import SessionLocal

    if not DEV_MODE:
        raise SystemExit("仅可在开发环境生成演示数据")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
        resident = _resident(session)
        count = len(list(session.scalars(select(IdPhotoWork).where(IdPhotoWork.resident_id == resident.id))))
        print(f"证件照演示作品已就位：{count} 份")
