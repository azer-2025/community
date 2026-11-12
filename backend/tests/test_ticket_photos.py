"""报修照片（A3-20～A3-23，D-129）：居民申请直传 → 传完确认（查类型和大小，压成大图、缩略图）→ 报修时带上 →
物业后台工单详情看缩略图和大图。只有上传的人能确认、能拿去报修；链接只给能看这张工单的人。对象存储换成字典。"""

import io
import random
import re

import pytest
from community_fixtures import FILES, fake_storage, jpeg
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.storage import StoredFile
from app.models.tickets import Ticket, TicketPhoto
from app.rules.tickets import REPAIR_PHOTOS_MAX
from app.security import create_resident_token
from app.seed import seed_if_empty
from app.services import photos

SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
MB = 1024 * 1024


@pytest.fixture(scope="module")
def c():
    with SessionLocal() as db:
        seed_if_empty(db)
    with TestClient(app) as client:
        yield client


@pytest.fixture(autouse=True)
def storage(monkeypatch):
    return fake_storage(monkeypatch)


@pytest.fixture(scope="module")
def people():
    """两户已绑定的居民：me 和别户的 other。"""
    with SessionLocal() as db:
        rows = db.scalars(select(Resident).where(Resident.activated.is_(True)).order_by(Resident.id)).all()
        me = rows[0]
        other = next(r for r in rows if r.house_id != me.house_id)
        return {k: (r.id, r.house_id) for k, r in {"me": me, "other": other}.items()}


def token(who: tuple[int, int]) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(*who)}"}


def staff(c, username: str = "zhuguan") -> dict:
    t = c.post("/api/auth/login", json={"username": username, "password": "Hys@2026"}).json()["token"]
    return {"Authorization": f"Bearer {t}"}


def apply(c, who, data: bytes, content_type="image/jpeg", service="tickets", size=None):
    body = {"service": service, "filename": "IMG_0012.jpg", "content_type": content_type, "size": size or len(data)}
    return c.post("/api/resident/uploads", json=body, headers=token(who))


def upload(c, who, data: bytes | None = None) -> dict:
    """像手机一样：申请 → 直传 → 确认，返回确认结果。"""
    data = data or jpeg()
    r = apply(c, who, data)
    assert r.status_code == 200, r.text
    FILES[r.json()["upload"]["fields"]["key"]] = data
    done = c.post(f"/api/resident/uploads/{r.json()['file_id']}/complete", headers=token(who))
    assert done.status_code == 200, done.text
    return done.json()


def big_jpeg() -> bytes:
    """一张 9～10 MB 的手机原图：杂色压不小，3840×2200。"""
    rng = random.Random(7)
    w, h = 3840, 2200
    out = io.BytesIO()
    Image.frombytes("RGB", (w, h), rng.randbytes(w * h * 3)).save(out, "JPEG", quality=95)
    return out.getvalue()


def stored(key_link: str) -> bytes:
    """假存储的临时链接是 mem://<key>。"""
    return FILES[key_link.removeprefix("mem://")]


def test_ten_mb_photo_is_compressed(c, people):
    data = big_jpeg()
    assert 9 * MB < len(data) <= 10 * MB
    photo = upload(c, people["me"], data)
    assert (photo["width"], photo["height"]) == (3840, 2200)
    large = Image.open(io.BytesIO(stored(photo["url"])))
    thumb = Image.open(io.BytesIO(stored(photo["thumb"])))
    assert (large.format, max(large.size)) == ("WEBP", photos.LARGE_SIDE)
    assert (thumb.format, max(thumb.size)) == ("WEBP", photos.THUMB_SIDE)
    assert len(stored(photo["url"])) < len(data) / 3  # 给人看的大图比原图小得多
    assert photo["expires_in"] == 30 * 60


def test_upload_form_and_date_folder(c, people):
    r = apply(c, people["me"], jpeg())
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"file_id", "upload", "max_size", "expires_in"}
    assert body["max_size"] == 10 * MB
    # 按北京日期分目录、随机文件名，不用居民的原文件名
    assert re.fullmatch(r"\d{4}/\d{2}/\d{2}/[0-9a-f]{32}\.jpg", body["upload"]["fields"]["key"])


@pytest.mark.parametrize(
    ("changes", "status", "words"),
    [
        ({"content_type": "image/heic"}, 415, "只能上传JPEG 图片、PNG 图片、WebP 图片"),
        ({"size": 10 * MB + 1}, 413, "文件不能超过 10 MB"),
        ({"service": "album"}, 400, "没有「album」这个上传用途"),
    ],
)
def test_upload_checks_type_size_and_service(c, people, changes, status, words):
    r = apply(c, people["me"], jpeg(), **changes)
    assert (r.status_code, r.json()["message"]) == (status, words)
    assert r.json()["code"] == {415: "unsupported_type", 413: "too_large", 400: "invalid_argument"}[status]


def test_upload_needs_resident_token(c):
    body = {"service": "tickets", "filename": "a.jpg", "content_type": "image/jpeg", "size": 10}
    assert c.post("/api/resident/uploads", json=body).status_code == 401
    assert c.post("/api/resident/uploads", json=body, headers=staff(c)).status_code == 401


def test_disguised_file_is_rejected(c, people, storage, monkeypatch):
    from app.storage import client

    fake = b"<html>" + b"x" * 200
    r = apply(c, people["me"], fake)
    key = r.json()["upload"]["fields"]["key"]
    storage[key] = fake
    monkeypatch.setattr(client, "inspect", lambda b, k: client.Stored(len(fake), "image/jpeg", fake[:16]))
    done = c.post(f"/api/resident/uploads/{r.json()['file_id']}/complete", headers=token(people["me"]))
    assert (done.status_code, done.json()["code"]) == (415, "unsupported_type")
    assert key not in storage  # 从存储删掉了


def test_others_cannot_see_or_use_my_photo(c, people):
    photo = upload(c, people["me"])
    # 别人拿编号确认：和不存在一样
    r = c.post(f"/api/resident/uploads/{photo['id']}/complete", headers=token(people["other"]))
    assert (r.status_code, r.json()["code"]) == (404, "not_found")
    # 别人拿编号去报修：拒绝
    other_id, other_house = people["other"]
    r = c.post(
        "/api/internal/tickets",
        json={**repair(other_id, other_house), "photos": [photo["id"]]},
        headers=SERVICE,
    )
    assert (r.status_code, r.json()["message"]) == (400, "第 1 张照片没传完或已失效，请重新上传")
    # 本人重复确认：同一张
    again = c.post(f"/api/resident/uploads/{photo['id']}/complete", headers=token(people["me"])).json()
    assert again["id"] == photo["id"]
    with SessionLocal() as db:
        assert db.scalar(select(TicketPhoto).where(TicketPhoto.file_id == photo["id"])).event_id is None


def repair(resident_id: int, house_id: int) -> dict:
    return {
        "resident_id": resident_id,
        "house_id": house_id,
        "category": "管道漏水",
        "urgency": "urgent",
        "title": "卫生间吊顶滴水",
        "description": "楼上可能漏水，晚上在家",
    }


def test_ticket_detail_shows_thumbs_and_large(c, people):
    pics = [upload(c, people["me"], jpeg(color=(n * 40, 90, 160))) for n in range(3)]
    r = c.post(
        "/api/internal/tickets", json={**repair(*people["me"]), "photos": [p["id"] for p in pics]}, headers=SERVICE
    )
    assert r.status_code == 201, r.text
    with SessionLocal() as db:
        ticket = db.scalar(select(Ticket).where(Ticket.no == r.json()["ticket_no"]))
        ticket_id = ticket.id
        originals = {p.file_id: db.get(StoredFile, p.file_id).key for p in ticket.events[0].photos}
    detail = c.get(f"/api/tickets/{ticket_id}", headers=staff(c, "kefu")).json()
    shown = detail["events"][0]["photos"]
    assert [p["id"] for p in shown] == [p["id"] for p in pics]  # 顺序照居民选的
    for p in shown:
        assert Image.open(io.BytesIO(stored(p["thumb"]))).format == "WEBP"
        assert max(Image.open(io.BytesIO(stored(p["url"]))).size) <= photos.LARGE_SIDE
        assert originals[p["id"]] not in p["url"] + p["thumb"]  # 原图不外发
    # 用过的照片不能再拿去报另一张
    again = c.post("/api/internal/tickets", json={**repair(*people["me"]), "photos": [pics[0]["id"]]}, headers=SERVICE)
    assert again.json()["message"] == "第 1 张照片已经用在别的报修里了，请重新上传"


def test_at_most_six_photos(c, people):
    ids = [upload(c, people["me"])["id"] for _ in range(REPAIR_PHOTOS_MAX + 1)]
    r = c.post("/api/internal/tickets", json={**repair(*people["me"]), "photos": ids}, headers=SERVICE)
    assert (r.status_code, r.json()["message"]) == (400, f"照片最多 {REPAIR_PHOTOS_MAX} 张")
    ok = c.post("/api/internal/tickets", json={**repair(*people["me"]), "photos": ids[:-1]}, headers=SERVICE)
    assert ok.status_code == 201
