"""hys-album 契约测试（A4-35）：search_photos 正常回照片卡、最多 6 张、只看本户、回收站里的不算、没找到时照实说、
未绑定、非法参数。中台没配大模型，按关键词拆（D-120）；拆分本身的用例在 backend/tests/test_album_search.py。"""

import os
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_album.server import server

pytestmark = pytest.mark.anyio


def residents(backend, activated: bool = True):
    from app.models.houses import Resident

    return list(backend.db.scalars(select(Resident).where(Resident.activated.is_(activated)).order_by(Resident.id)))


def identity(r) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-album", user_id=r.id, household_id=r.house_id)


@pytest.fixture
def family(backend, monkeypatch):
    """第一位已绑定居民的相册：2025 年春节前后 8 张（有一张在回收站），宠物 1 张；别的户 1 张宠物照。
    测试库整个会话共用，每条用例都会再放一批，断言不依赖总张数。"""
    from app.models.album import AlbumPhoto, AlbumPhotoTag
    from app.models.storage import UPLOAD_DONE, StoredFile
    from app.services import album as svc

    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    me = residents(backend)[0]
    other = next(r for r in residents(backend) if r.house_id != me.house_id)
    db = backend.db

    def add(r, when: datetime, tag: str, deleted: bool = False) -> int:
        album = svc.album_of(db, r)
        f = StoredFile(service="album", key=f"t/{os.urandom(8).hex()}.jpg", filename="a.jpg",
                       content_type="image/jpeg", size=1000, uploader=f"resident:{r.id}", status=UPLOAD_DONE)  # fmt: skip
        db.add(f)
        db.flush()
        at = when.replace(tzinfo=None)
        p = AlbumPhoto(album_id=album.id, file_id=f.id, thumb_key=f.key + "_thumb.jpg", thumb_size=0, size=1000,
                       width=4, height=3, taken_at=at, sort_at=at, uploader_id=r.id, uploader_name=r.name,
                       deleted_at=at if deleted else None)  # fmt: skip
        db.add(p)
        db.flush()
        db.add(AlbumPhotoTag(photo_id=p.id, tag=tag))
        db.commit()
        return p.id

    for day in range(26, 32):
        add(me, datetime(2025, 1, day, 4, tzinfo=UTC), "节日")
    add(me, datetime(2025, 2, 2, 4, tzinfo=UTC), "聚餐")
    add(me, datetime(2025, 2, 3, 4, tzinfo=UTC), "聚餐", deleted=True)
    pet = add(me, datetime(2025, 6, 1, 4, tzinfo=UTC), "宠物")
    others = add(other, datetime(2025, 6, 2, 4, tzinfo=UTC), "宠物")
    return {"me": me, "pet": pet, "others": others, "album": svc.album_of(db, me).id}


async def test_search_returns_photo_card(backend, family):
    data = assert_ok(
        await call(server, "search_photos", {"query": "2025年过年的照片"}, identity=identity(family["me"]))
    )
    assert set(data) == {"query", "summary", "total", "notes", "photos", "link", "by"}
    assert data["total"] >= 7 and len(data["photos"]) == 6  # 照片卡最多 6 张，回收站里那张不算
    assert data["summary"].startswith("2025年春节")
    assert data["link"].startswith("/s/album/search?q=") and data["by"] == "keywords"
    first = data["photos"][0]
    assert set(first) == {"id", "thumb", "taken_at"} and first["taken_at"].endswith("+08:00")


async def test_only_own_household(backend, family):
    data = assert_ok(await call(server, "search_photos", {"query": "家里狗的照片"}, identity=identity(family["me"])))
    from app.models.album import AlbumPhoto

    ids = [p["id"] for p in data["photos"]]
    assert family["pet"] in ids and family["others"] not in ids  # 别户那张宠物照看不到
    assert {backend.db.get(AlbumPhoto, i).album_id for i in ids} == {family["album"]}


async def test_nothing_found_says_why(backend, family):
    data = assert_ok(await call(server, "search_photos", {"query": "随便来点"}, identity=identity(family["me"])))
    assert data["total"] == 0 and data["photos"] == [] and "换个说法" in data["notes"][-1]


async def test_not_bound(backend, family):
    unbound = residents(backend, activated=False)[0]
    assert_error(await call(server, "search_photos", {"query": "宠物"}, identity=identity(unbound)), "not_bound")
    who = Identity(agent="contract-test", trace_id="t")
    assert_error(await call(server, "search_photos", {"query": "宠物"}, identity=who), "not_bound")


@pytest.mark.parametrize("query", ["   ", "很" * 41, "很" * 300])
async def test_invalid_query(backend, family, query):
    err = assert_error(
        await call(server, "search_photos", {"query": query}, identity=identity(family["me"])), "invalid_argument"
    )
    assert err["message"]
