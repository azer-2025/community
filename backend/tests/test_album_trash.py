"""AI 相册回收站（A5-34）与打包导出（A5-35）：谁能删、谁能恢复，删了哪里看不到，30 天到期彻底删；
全部照片打成 zip、打好发站内信、3 天后删掉。存储换成内存里的假存储（tests/album_kit.py）。"""

import io
import zipfile
from datetime import timedelta

import pytest
from album_kit import add_photo, auth, clear_album, cn, fake_storage, make_house  # noqa: F401
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.album import AlbumExport, AlbumPhoto, AlbumPhotoTag
from app.models.storage import StoredFile
from app.services import album as svc
from app.services import jobs, notify
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def home(c):
    return make_house("回收站测试楼", "1993333")


@pytest.fixture
def photos(home, fake_storage):  # noqa: F811
    """业主传两张、家属传一张。"""
    clear_album(home["owner"])
    owner, family = home["owner"], home["family"]
    return {
        "o1": add_photo(fake_storage, owner, cn(2026, 3, 1), tags=("旅行",)),
        "o2": add_photo(fake_storage, owner, cn(2026, 3, 2)),
        "f1": add_photo(fake_storage, family, cn(2026, 3, 3), tags=("旅行",)),
    }


def ids_in_timeline(c, r) -> list[int]:
    return [p["id"] for p in c.get("/api/album/photos", headers=auth(r)).json()["items"]]


def test_member_deletes_only_own(c, home, photos):
    family, owner = home["family"], home["owner"]
    r = c.delete(f"/api/album/photos/{photos['o1']}", headers=auth(family))
    assert r.status_code == 403 and "只能删自己传的" in r.json()["detail"]
    assert c.get(f"/api/album/photos/{photos['o1']}", headers=auth(family)).json()["can_delete"] is False
    assert c.get(f"/api/album/photos/{photos['f1']}", headers=auth(family)).json()["can_delete"] is True
    assert c.delete(f"/api/album/photos/{photos['f1']}", headers=auth(family)).json() == {"deleted": 1}
    # 户主能删别人传的
    assert c.delete(f"/api/album/photos/{photos['o1']}", headers=auth(owner)).status_code == 200
    # 别户删不了、也看不到
    assert c.delete(f"/api/album/photos/{photos['o2']}", headers=auth(home["other"])).status_code == 404


def test_trashed_photos_hidden_everywhere(c, home, photos):
    owner = home["owner"]
    c.delete(f"/api/album/photos/{photos['f1']}", headers=auth(owner))
    assert photos["f1"] not in ids_in_timeline(c, owner)
    assert c.get(f"/api/album/photos/{photos['f1']}", headers=auth(owner)).status_code == 404
    tags = c.get("/api/album/tags", headers=auth(owner)).json()["items"]
    assert [(t["tag"], t["photos"]) for t in tags] == [("旅行", 1)]
    # 再删一次：已经在回收站里了，说没有
    assert c.delete(f"/api/album/photos/{photos['f1']}", headers=auth(owner)).status_code == 404


def test_trash_list_and_restore_rights(c, home, photos):
    owner, family = home["owner"], home["family"]
    c.delete(f"/api/album/photos/{photos['o2']}", headers=auth(owner))
    c.delete(f"/api/album/photos/{photos['f1']}", headers=auth(family))
    data = c.get("/api/album/trash", headers=auth(family)).json()
    assert data["keep_days"] == 30
    rows = {p["id"]: p for p in data["items"]}
    assert rows[photos["o2"]]["deleted_by"] == owner.name and rows[photos["o2"]]["can_restore"] is False
    assert rows[photos["f1"]]["can_restore"] is True and rows[photos["f1"]]["days_left"] == 30
    # 成员恢复不了户主删的，一张不能恢复就一张都不恢复
    r = c.post("/api/album/trash/restore", json={"ids": [photos["f1"], photos["o2"]]}, headers=auth(family))
    assert r.status_code == 403
    assert c.post("/api/album/trash/restore", json={"ids": [photos["f1"]]}, headers=auth(family)).json() == {
        "restored": 1
    }
    # 户主能恢复全部
    assert c.post("/api/album/trash/restore", json={"ids": [photos["o2"]]}, headers=auth(owner)).status_code == 200
    assert set(ids_in_timeline(c, owner)) == set(photos.values())
    assert c.get("/api/album/trash", headers=auth(owner)).json()["items"] == []
    assert c.post("/api/album/trash/restore", json={"ids": []}, headers=auth(owner)).status_code == 400


def test_erase_deletes_files_and_rows(c, home, photos, fake_storage):  # noqa: F811
    owner = home["owner"]
    with SessionLocal() as db:
        photo = db.get(AlbumPhoto, photos["o1"])
        keys = [photo.thumb_key, db.get(StoredFile, photo.file_id).key]
    assert all(k in fake_storage.files for k in keys)
    c.delete(f"/api/album/photos/{photos['o1']}", headers=auth(owner))
    # 不在回收站里的不能彻底删
    assert c.post("/api/album/trash/erase", json={"ids": [photos["o2"]]}, headers=auth(owner)).status_code == 404
    assert c.post("/api/album/trash/erase", json={"ids": [photos["o1"]]}, headers=auth(owner)).json() == {"erased": 1}
    assert not any(k in fake_storage.files for k in keys)
    with SessionLocal() as db:
        assert db.get(AlbumPhoto, photos["o1"]) is None
        assert not db.scalars(select(AlbumPhotoTag).where(AlbumPhotoTag.photo_id == photos["o1"])).all()


def test_purge_after_30_days(c, home, photos):
    owner = home["owner"]
    c.delete(f"/api/album/photos/{photos['o2']}", headers=auth(owner))
    now = utcnow()
    with SessionLocal() as db:
        jobs.run("album.purge", now + timedelta(days=29))
        assert db.get(AlbumPhoto, photos["o2"]) is not None
        jobs.run("album.purge", now + timedelta(days=30, minutes=1))
        db.expire_all()
        assert db.get(AlbumPhoto, photos["o2"]) is None
        assert db.get(AlbumPhoto, photos["o1"]) is not None  # 没删的不动


# ---- 打包导出（A5-35） ----


def test_export_zip(c, home, photos, fake_storage):  # noqa: F811
    owner, family = home["owner"], home["family"]
    c.delete(f"/api/album/photos/{photos['o2']}", headers=auth(owner))
    assert c.get("/api/album/export", headers=auth(family)).json() == {"export": None, "photos": 2}
    out = c.post("/api/album/export", headers=auth(family)).json()
    assert out["export"]["status"] == "queued"
    assert c.post("/api/album/export", headers=auth(owner)).status_code == 409  # 同时只打一个包
    assert svc.media_pending() == 1
    data = c.get("/api/album/export", headers=auth(owner)).json()["export"]
    assert data["status"] == "done" and data["photos"] == 2 and data["url"]
    with SessionLocal() as db:
        exp = db.scalars(select(AlbumExport).where(AlbumExport.id == data["id"])).one()
        names = zipfile.ZipFile(io.BytesIO(fake_storage.files[exp.file_key])).namelist()
        # 文件名是北京时间的拍摄时间；回收站里的不打进去
        assert names == ["2026-03-01_120000.jpg", "2026-03-03_120000.jpg"]
        sent = notify.sent_to(db, "album", resident_id=family.id)
        assert sent[-1].title == "照片打包好了" and sent[-1].link == "/s/album/export"
        # 3 天后删掉文件、记为过期
        key = exp.file_key
        jobs.run("album.purge", utcnow() + timedelta(days=3, minutes=1))
        db.refresh(exp)
        assert exp.status == "expired" and key not in fake_storage.files
    assert c.get("/api/album/export", headers=auth(owner)).json()["export"]["url"] is None


def test_export_empty_album(c, home, fake_storage):  # noqa: F811
    clear_album(home["owner"])
    r = c.post("/api/album/export", headers=auth(home["owner"]))
    assert r.status_code == 400 and "还没有照片" in r.json()["detail"]
