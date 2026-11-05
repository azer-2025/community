"""AI 相册（A2-31～A2-35）：居民身份、同户共享与隔离、家庭空间、上传、EXIF 与缩略图、时间线翻页。

不连存储的部分每次都跑；真上传（直传、登记、读原图生成缩略图）要 STORAGE_TEST_ENDPOINT，同 tests/test_storage.py。
"""

import io
import os
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.album import Album, AlbumPhoto
from app.models.houses import Building, House, Resident
from app.models.storage import UPLOAD_DONE, UPLOAD_REJECTED, StoredFile
from app.rules.album import GB, PAGE_SIZE, QUOTA_BYTES, THUMB_SHORT_SIDE
from app.security import create_resident_token
from app.services.album import size_text, taken_at_of, thumbnail, upright_size
from app.storage import client as storage
from app.storage.buckets import BUCKETS
from app.timeutil import utcnow

needs_storage = pytest.mark.skipif(
    not os.getenv("STORAGE_TEST_ENDPOINT"), reason="要连 RustFS：CI 的 backend-test 里跑，本地设 STORAGE_TEST_ENDPOINT"
)


def utc(*args: int) -> datetime:
    """库里存的不带时区的 UTC 时间。"""
    return datetime(*args, tzinfo=UTC).replace(tzinfo=None)


def jpeg(size=(1200, 800), taken: str | None = None, zone: str | None = None, orientation: int | None = None) -> bytes:
    exif = Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    sub = {36867: taken} if taken else {}
    if zone:
        sub[36881] = zone
    if sub:
        exif[0x8769] = sub
    out = io.BytesIO()
    Image.new("RGB", size, (200, 120, 60)).save(out, "JPEG", exif=exif)
    return out.getvalue()


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    """两套房：A 房有业主、家属、租户、还没绑定的人；B 房一位业主。"""
    with SessionLocal() as db:
        building = Building(name="相册测试楼")
        db.add(building)
        db.flush()
        house_a, house_b = (
            House(building=building, unit="1", room="0101"),
            House(building=building, unit="1", room="0102"),
        )
        db.add_all([house_a, house_b])
        db.flush()
        rows = {
            "owner": Resident(house=house_a, name="相册业主", phone="19911110001", relation="业主", activated=True),
            "family": Resident(house=house_a, name="相册家属", phone="19911110002", relation="家属", activated=True),
            "tenant": Resident(house=house_a, name="相册租户", phone="19911110003", relation="租户", activated=True),
            "unbound": Resident(house=house_a, name="相册未绑", phone="19911110004", relation="家属", activated=False),
            "other": Resident(house=house_b, name="别户业主", phone="19911110005", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def add_photos(resident: Resident, sort_ats: list[datetime], size: int = 1000) -> list[int]:
    """直接往库里放照片（不连存储），测时间线和空间。"""
    with SessionLocal() as db:
        album = db.scalar(select(Album).where(Album.house_id == resident.house_id, Album.household == "owner"))
        if album is None:
            album = Album(house_id=resident.house_id, household="owner")
            db.add(album)
            db.flush()
        ids = []
        for at in sort_ats:
            f = StoredFile(
                service="album",
                key=f"t/{os.urandom(8).hex()}.jpg",
                filename="a.jpg",
                content_type="image/jpeg",
                size=size,
                uploader=f"resident:{resident.id}",
                status=UPLOAD_DONE,
            )
            db.add(f)
            db.flush()
            photo = AlbumPhoto(
                album_id=album.id,
                file_id=f.id,
                thumb_key=f.key + "_thumb.jpg",
                thumb_size=0,
                size=size,
                width=4,
                height=3,
                taken_at=at,
                sort_at=at,
                uploader_id=resident.id,
                uploader_name=resident.name,
            )
            db.add(photo)
            db.flush()
            ids.append(photo.id)
        db.commit()
        return ids


# ---- 居民身份 ----


def test_needs_resident_token(c, people):
    assert c.get("/api/album/summary").status_code == 401
    staff = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
    assert c.get("/api/album/summary", headers={"Authorization": f"Bearer {staff}"}).status_code == 401
    assert c.get("/api/album/summary", headers=auth(people["unbound"])).status_code == 401  # 还没绑定
    moved = people["owner"]
    stale = create_resident_token(moved.id, people["other"].house_id)  # 令牌里的房屋和台账对不上
    assert c.get("/api/album/summary", headers={"Authorization": f"Bearer {stale}"}).status_code == 401


# ---- 同户共享、别户看不到（A2-34） ----


def test_household_shares_one_album(c, people):
    owner = c.get("/api/album/summary", headers=auth(people["owner"])).json()
    family = c.get("/api/album/summary", headers=auth(people["family"])).json()
    tenant = c.get("/api/album/summary", headers=auth(people["tenant"])).json()
    assert owner["household"] == family["household"] == "业主组"
    assert owner["members"] == family["members"] == ["相册业主", "相册家属"]  # 没绑定的不算
    assert tenant["household"] == "租户组" and tenant["members"] == ["相册租户"]
    assert owner["house"] == "相册测试楼1单元0101"


def test_other_household_cannot_see(c, people):
    [photo] = add_photos(people["owner"], [utc(2026, 3, 1, 4)])
    assert c.get(f"/api/album/photos/{photo}", headers=auth(people["family"])).status_code == 200
    for who in ("tenant", "other"):
        assert c.get(f"/api/album/photos/{photo}", headers=auth(people[who])).status_code == 404
        ids = [p["id"] for p in c.get("/api/album/photos", headers=auth(people[who])).json()["items"]]
        assert photo not in ids


# ---- 上传前检查、家庭空间（A2-32、A2-35） ----


def apply(c, who: Resident, size: int, content_type: str = "image/jpeg"):
    body = {"filename": "春节.jpg", "content_type": content_type, "size": size}
    return c.post("/api/album/uploads", json=body, headers=auth(who))


def test_upload_checks_type_and_size(c, people):
    for content_type in ("image/heic", "image/gif", "video/mp4"):
        assert apply(c, people["tenant"], 1000, content_type).json()["detail"] == "只能上传JPEG、PNG、WebP格式的照片"
    assert apply(c, people["tenant"], 21 * 1024 * 1024).json()["detail"] == "文件不能超过 20 MB"
    form = apply(c, people["tenant"], 1000).json()
    assert form["url"] and form["fields"]["Content-Type"] == "image/jpeg"
    with SessionLocal() as db:
        assert db.get(StoredFile, form["id"]).uploader == f"resident:{people['tenant'].id}"


def test_space_full_rejects_upload(c, people):
    who = people["other"]
    add_photos(who, [utc(2025, 1, 1)], size=QUOTA_BYTES - 5 * 1024 * 1024)
    space = c.get("/api/album/summary", headers=auth(who)).json()["space"]
    assert space["percent"] == 99 and space["warn"] is True and space["total"] == 5 * GB
    assert apply(c, who, 4 * 1024 * 1024).status_code == 200  # 还放得下
    r = apply(c, who, 6 * 1024 * 1024)
    assert r.json()["detail"] == "家庭空间满了：每户 5 GB，只剩 5.0 MB，这张有 6.0 MB"


def test_space_text_small_sizes():
    assert size_text(100 * 1024) == "100 KB" and size_text(1) == "1 KB" and size_text(3 * 1024**2) == "3.0 MB"


def test_summary_warns_from_90_percent(c, people):
    assert c.get("/api/album/summary", headers=auth(people["tenant"])).json()["space"]["warn"] is False


# ---- 时间线翻页（A2-33） ----


def test_timeline_pages_newest_first(c, people):
    who = people["family"]
    start = utc(2024, 1, 1)
    # 130 张，每 3 张同一个时间：同一时间的按 id 倒序，翻页不重不漏
    add_photos(who, [start + timedelta(hours=i // 3) for i in range(130)])
    seen, cursor, pages = [], "", 0
    while True:
        page = c.get("/api/album/photos", params={"cursor": cursor, "limit": 50}, headers=auth(who)).json()
        seen += page["items"]
        pages += 1
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert pages == 3
    ids = [p["id"] for p in seen]
    assert len(ids) == len(set(ids))
    keys = [(p["taken_at"], p["id"]) for p in seen]
    assert keys == sorted(keys, reverse=True)
    assert seen[0]["month"] == "2026-03"  # test_other_household_cannot_see 放的那张，同户能看到
    assert {p["month"] for p in seen} >= {"2024-01"}
    assert c.get("/api/album/photos", params={"cursor": "乱写"}, headers=auth(who)).status_code == 400


def test_default_page_size(c, people):
    assert len(c.get("/api/album/photos", headers=auth(people["owner"])).json()["items"]) == PAGE_SIZE


def test_month_is_beijing_time(c, people):
    who = people["tenant"]
    add_photos(who, [])  # 建相册
    with SessionLocal() as db:
        album = db.scalar(select(Album).where(Album.house_id == who.house_id, Album.household == "tenant"))
        f = StoredFile(
            service="album",
            key="t/m.jpg",
            filename="m.jpg",
            content_type="image/jpeg",
            size=1,
            uploader="x",
            status=UPLOAD_DONE,
        )
        db.add(f)
        db.flush()
        at = utc(2026, 1, 31, 17)  # UTC 1 月 31 日 17 点 = 北京 2 月 1 日 1 点
        db.add(
            AlbumPhoto(
                album_id=album.id,
                file_id=f.id,
                thumb_key="t/m_thumb.jpg",
                thumb_size=0,
                size=1,
                width=1,
                height=1,
                taken_at=at,
                sort_at=at,
                uploader_id=who.id,
                uploader_name=who.name,
            )
        )
        db.commit()
    [item] = c.get("/api/album/photos", headers=auth(who)).json()["items"]
    assert item["month"] == "2026-02" and item["taken_at"] == "2026-02-01T01:00:00+08:00"


# ---- 读 EXIF、缩略图（不连存储） ----


def test_exif_taken_at_beijing_by_default():
    with Image.open(io.BytesIO(jpeg(taken="2024:02:10 18:30:00"))) as image:
        assert taken_at_of(image) == utc(2024, 2, 10, 10, 30)  # 北京 18:30 = UTC 10:30
    with Image.open(io.BytesIO(jpeg(taken="2024:02:10 18:30:00", zone="+09:00"))) as image:
        assert taken_at_of(image) == utc(2024, 2, 10, 9, 30)  # 照片里写了东京时间


@pytest.mark.parametrize("taken", [None, "0000:00:00 00:00:00", "2099:01:01 00:00:00", "不是时间"])
def test_no_or_bad_exif_time(taken):
    with Image.open(io.BytesIO(jpeg(taken=taken))) as image:
        assert taken_at_of(image) is None


def test_thumbnail_upright_and_short_side():
    with Image.open(io.BytesIO(jpeg(size=(1200, 800), orientation=6))) as image:  # 手机竖着拍，存的是横的
        assert upright_size(image) == (800, 1200)
        thumb = thumbnail(image)
    with Image.open(io.BytesIO(thumb)) as t:
        assert t.format == "JPEG" and t.size == (THUMB_SHORT_SIDE, 600)


def test_thumbnail_transparent_png_and_small_image():
    out = io.BytesIO()
    Image.new("RGBA", (300, 200), (0, 0, 0, 0)).save(out, "PNG")
    with Image.open(io.BytesIO(out.getvalue())) as image:
        thumb = thumbnail(image)
    with Image.open(io.BytesIO(thumb)) as t:
        assert t.mode == "RGB" and t.size == (300, 200)  # 比缩略图还小的不放大
        assert t.getpixel((10, 10)) == (255, 255, 255)  # 透明处垫白


# ---- 开发模式登录居民端 ----


def test_dev_resident_login(c, people):
    r = c.get("/api/dev/resident-login", params={"resident_id": people["owner"].id, "next": "/r/s/album/"})
    assert r.status_code == 200 and "hys-resident-token" in r.text and '"/r/s/album/"' in r.text
    assert c.get("/api/dev/resident-login", params={"resident_id": people["unbound"].id}).status_code == 404
    assert (
        c.get("/api/dev/resident-login", params={"resident_id": people["owner"].id, "next": "https://x"}).status_code
        == 400
    )
    r = c.get("/api/dev/resident-login", params={"resident_id": people["owner"].id, "next": "/r/</script><b>"})
    assert "</script><b>" not in r.text


# ---- 连存储：直传、登记、读原图生成缩略图 ----


def upload(c, who: Resident, data: bytes, content_type: str = "image/jpeg") -> int:
    form = apply(c, who, len(data), content_type).json()
    sent = httpx.post(form["url"], data=form["fields"], files={"file": ("p.jpg", data, content_type)})
    assert sent.status_code in (200, 204), sent.text
    return form["id"]


@needs_storage
def test_upload_register_reads_exif_and_makes_thumbnail(c, people):
    storage.ensure_buckets(BUCKETS)
    who = people["tenant"]
    file_id = upload(c, who, jpeg(size=(3000, 2000), taken="2023:10:01 09:15:00", orientation=6))
    r = c.post("/api/album/photos", json={"file_id": file_id}, headers=auth(who))
    assert r.status_code == 200, r.text
    photo = r.json()
    assert photo["taken_at"] == "2023-10-01T09:15:00+08:00" and photo["month"] == "2023-10"
    assert (photo["width"], photo["height"]) == (2000, 3000)
    assert photo["space"]["photos"] >= 1
    thumb = httpx.get(photo["thumb"])
    with Image.open(io.BytesIO(thumb.content)) as t:
        assert t.size == (THUMB_SHORT_SIDE, 600)
    # 断网重试：同一个文件再登记一次还是这张
    assert c.post("/api/album/photos", json={"file_id": file_id}, headers=auth(who)).json()["id"] == photo["id"]
    detail = c.get(f"/api/album/photos/{photo['id']}", headers=auth(who)).json()
    assert detail["uploader"] == "相册租户" and httpx.get(detail["url"]).status_code == 200
    # 别人传的文件不能拿来登记
    assert c.post("/api/album/photos", json={"file_id": file_id}, headers=auth(people["owner"])).status_code == 404


@needs_storage
def test_photo_without_exif_sorts_by_upload_time(c, people):
    who = people["tenant"]
    out = io.BytesIO()
    Image.new("RGB", (500, 500), "blue").save(out, "PNG")
    before = utcnow()
    file_id = upload(c, who, out.getvalue(), "image/png")
    photo = c.post("/api/album/photos", json={"file_id": file_id}, headers=auth(who)).json()
    assert photo["taken_at"] is None
    first = c.get("/api/album/photos", headers=auth(who)).json()["items"][0]
    assert first["id"] == photo["id"]  # 没有拍摄时间，按刚上传排在最前
    with SessionLocal() as db:
        assert db.get(AlbumPhoto, photo["id"]).sort_at >= before


@needs_storage
def test_broken_photo_rejected(c, people):
    who = people["tenant"]
    broken = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 500  # 文件头像 JPEG，内容是坏的
    file_id = upload(c, who, broken)
    r = c.post("/api/album/photos", json={"file_id": file_id}, headers=auth(who))
    assert r.status_code == 400 and "打不开" in r.json()["detail"]
    with SessionLocal() as db:
        f = db.get(StoredFile, file_id)
        assert f.status == UPLOAD_REJECTED and storage.inspect(BUCKETS["album"], f.key) is None
