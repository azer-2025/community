"""AI 相册 W4～W5 测试（test_album_fix / search / video / trash）共用的小工具：建一户人、假的对象存储、直接往相册里放照片。

不连真存储：`fake_storage` 把 app.storage.client 的读写删换成内存里的字典，测试能核对写进去、删掉了什么。
临时链接（temp_link）是本地签名，不用连存储，照常用。
"""

import io
import os
from datetime import UTC, datetime

import pytest
from PIL import Image
from sqlalchemy import delete, select

from app.db import SessionLocal
from app.models.album import Album, AlbumPhoto, AlbumPhotoTag
from app.models.houses import Building, House, Resident
from app.models.storage import UPLOAD_DONE, StoredFile
from app.security import create_resident_token
from app.services import album as svc
from app.storage import client as storage


def utc(*args: int) -> datetime:
    return datetime(*args, tzinfo=UTC).replace(tzinfo=None)


def cn(y: int, m: int, d: int, hh: int = 12) -> datetime:
    """北京时间某天中午 → 库里的 UTC。"""
    return utc(y, m, d, hh - 8)


def jpeg(size=(640, 480), color=(200, 120, 60)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "JPEG")
    return out.getvalue()


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def make_house(name: str, phone_prefix: str) -> dict[str, Resident]:
    """一栋楼两套房：A 房业主、家属，B 房一位业主（别户）。phone_prefix 7 位，各测试文件不同。"""
    with SessionLocal() as db:
        building = Building(name=name)
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        db.add_all([a, b])
        db.flush()
        rows = {
            "owner": Resident(house=a, name="张业主", phone=f"{phone_prefix}0001", relation="业主", activated=True),
            "family": Resident(house=a, name="张家属", phone=f"{phone_prefix}0002", relation="家属", activated=True),
            "other": Resident(house=b, name="李别户", phone=f"{phone_prefix}0003", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


class FakeStorage:
    def __init__(self):
        self.files: dict[str, bytes] = {}

    def put_bytes(self, bucket, key, data, content_type):
        self.files[key] = data

    def put_file(self, bucket, key, path, content_type):
        self.files[key] = path.read_bytes()

    def read(self, bucket, key):
        return self.files[key]

    def delete(self, bucket, key):
        self.files.pop(key, None)


@pytest.fixture
def fake_storage(monkeypatch) -> FakeStorage:
    fake = FakeStorage()
    for name in ("put_bytes", "put_file", "read", "delete"):
        monkeypatch.setattr(storage, name, getattr(fake, name))
    monkeypatch.setattr(svc, "kick", lambda: None)  # 人脸、标签后台线程不起
    monkeypatch.setattr(svc, "kick_media", lambda: None)  # 修复、视频、打包测试里直接调 media_pending
    return fake


def album_id(r: Resident) -> int:
    with SessionLocal() as db:
        return svc.album_of(db, db.get(Resident, r.id)).id


def add_photo(
    fake: FakeStorage,
    r: Resident,
    when: datetime,
    *,
    data: bytes | None = None,
    tags: tuple[str, ...] = (),
    taken: bool = True,
) -> int:
    """往 r 所在住户组的相册里放一张照片（原图、缩略图都进假存储），返回照片 id。"""
    data = data or jpeg()
    with SessionLocal() as db:
        album = svc.album_of(db, db.get(Resident, r.id))
        key = f"t/{os.urandom(8).hex()}.jpg"
        fake.files[key] = data
        fake.files[key[:-4] + "_thumb.jpg"] = data
        f = StoredFile(
            service="album",
            key=key,
            filename="photo.jpg",
            content_type="image/jpeg",
            size=len(data),
            uploader=f"resident:{r.id}",
            status=UPLOAD_DONE,
        )
        db.add(f)
        db.flush()
        with Image.open(io.BytesIO(data)) as img:
            w, h = img.size
        photo = AlbumPhoto(
            album_id=album.id,
            file_id=f.id,
            thumb_key=key[:-4] + "_thumb.jpg",
            thumb_size=len(data),
            size=len(data),
            width=w,
            height=h,
            taken_at=when if taken else None,
            sort_at=when,
            uploader_id=r.id,
            uploader_name=r.name,
            tags_at=when,
            faces_at=when,
        )
        db.add(photo)
        db.flush()
        db.add_all(AlbumPhotoTag(photo_id=photo.id, tag=t) for t in tags)
        db.commit()
        return photo.id


def clear_album(r: Resident) -> None:
    """清空这一户相册里的照片（测试之间互不影响）。"""
    from app.models.album import AlbumExport, AlbumFace, AlbumFix, AlbumPerson, AlbumVideo
    from app.models.ledger import LedgerEntry
    from app.models.payments import PayOrder, PayRefund, PayTxn

    with SessionLocal() as db:
        album = db.scalar(select(Album).where(Album.house_id == r.house_id))
        if album is None:
            return
        ids = list(db.scalars(select(AlbumPhoto.id).where(AlbumPhoto.album_id == album.id)))
        # 修复的支付单（biz + biz_id 唯一）一起删：SQLite 删了最大的 id 会重用，不删新修复会撞上旧支付单
        fixes = list(db.scalars(select(AlbumFix.id).where(AlbumFix.album_id == album.id)))
        orders = list(db.scalars(select(PayOrder.id).where(PayOrder.biz == "album_fix", PayOrder.biz_id.in_(fixes))))
        db.execute(delete(LedgerEntry).where(LedgerEntry.pay_order_id.in_(orders)))
        for model in (PayTxn, PayRefund):
            for row in db.scalars(select(model).where(model.order_id.in_(orders))):
                db.delete(row)
        db.flush()
        for row in db.scalars(select(PayOrder).where(PayOrder.id.in_(orders))):
            db.delete(row)
        for model in (AlbumFix, AlbumVideo, AlbumExport):
            for row in db.scalars(select(model).where(model.album_id == album.id)):
                db.delete(row)
        for row in db.scalars(select(AlbumFace).where(AlbumFace.album_id == album.id)):
            db.delete(row)
        for row in db.scalars(select(AlbumPhotoTag).where(AlbumPhotoTag.photo_id.in_(ids))):
            db.delete(row)
        db.flush()
        for row in db.scalars(select(AlbumPerson).where(AlbumPerson.album_id == album.id)):
            db.delete(row)
        for row in db.scalars(select(AlbumPhoto).where(AlbumPhoto.album_id == album.id)):
            db.delete(row)
        album.face_on_at = album.face_by = album.face_version = None
        db.commit()
