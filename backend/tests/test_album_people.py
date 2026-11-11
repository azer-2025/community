"""AI 相册人物与场景（A3-31～A3-35）：户主开关、人脸聚类、命名合并、「这张不是 TA」、「这是我」与删除、场景标签。

人脸模型和看图模型换成假的：每张照片里有谁按测试给的特征来，标签按测试给的话来。真模型的聚类效果见
agents/evals/reports/album-faces.md（python -m app.services.album eval-faces）。
"""

import os
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.ai import faces
from app.db import SessionLocal
from app.main import app
from app.models.album import Album, AlbumFace, AlbumPerson, AlbumPhoto, AlbumPhotoTag
from app.models.houses import Building, House, Resident
from app.models.storage import UPLOAD_DONE, StoredFile
from app.rules import album as rules
from app.security import create_resident_token
from app.services import album as svc
from app.timeutil import utcnow

DIM = 512
RNG = np.random.default_rng(7)


def unit(v: np.ndarray) -> np.ndarray:
    return (v / np.linalg.norm(v)).astype(np.float32)


# 三个家人各一个「本人」方向，每张照片在本人方向上加噪声：同一人相似度约 0.7，不同人约 0
FAMILY = {name: unit(RNG.normal(size=DIM)) for name in ("奶奶", "爸爸", "孙子")}


def shot(name: str) -> np.ndarray:
    return unit(FAMILY[name] + RNG.normal(size=DIM) * 0.045)


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    with SessionLocal() as db:
        building = Building(name="人物测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0201"), House(building=building, unit="1", room="0202")
        db.add_all([a, b])
        db.flush()
        rows = {
            "owner": Resident(house=a, name="人物业主", phone="19922220001", relation="业主", activated=True),
            "family": Resident(house=a, name="人物家属", phone="19922220002", relation="家属", activated=True),
            "tenant": Resident(house=a, name="人物租户", phone="19922220003", relation="租户", activated=True),
            "other": Resident(house=b, name="别户业主", phone="19922220004", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def scene(people, monkeypatch):
    """户 A 业主组相册里放照片：每张照片里有谁（特征）、看图模型回什么话，都由测试定。"""
    who: dict[int, list[np.ndarray]] = {}
    said: dict[int, str] = {}
    monkeypatch.setattr(svc, "kick", lambda: None)
    monkeypatch.setattr(faces, "installed", lambda: True)
    monkeypatch.setattr(
        faces,
        "faces_in",
        lambda image, min_score, min_px: [
            faces.Face((0.1 * i, 0.2, 0.2, 0.25), 0.9, v) for i, v in enumerate(who.get(image.photo_id, []))
        ],
    )

    def describe(http, db, path, prompt, caller):
        assert "、".join(rules.SCENE_TAGS) in prompt and Image.open(path).format == "JPEG"
        text = said[_current["id"]]
        if text == "boom":
            raise svc.ai_client.AiError("看图模型超时")
        return SimpleNamespace(text=text)

    _current: dict[str, int] = {}
    real_tag = svc.tag_photo

    def tag_photo(db, http, photo):
        _current["id"] = photo.id
        return real_tag(db, http, photo)

    monkeypatch.setattr(svc.vision, "describe", describe)
    monkeypatch.setattr(svc, "tag_photo", tag_photo)

    class FakeImage:
        def __init__(self, photo_id):
            self.photo_id = photo_id

        def save(self, path, *args, **kwargs):
            Image.new("RGB", (4, 4)).save(path, "JPEG")

    monkeypatch.setattr(svc, "_read_upright", lambda photo, db, side: FakeImage(photo.id))

    owner = people["owner"]
    with SessionLocal() as db:
        album = svc.album_of(db, db.get(Resident, owner.id))
        for model in (AlbumFace, AlbumPhotoTag):
            for row in db.scalars(select(model)):
                db.delete(row)
        db.flush()
        for model in (AlbumPerson, AlbumPhoto):
            for row in db.scalars(select(model).where(model.album_id == album.id)):
                db.delete(row)
        album.face_on_at = album.face_by = album.face_version = None
        # 别的测试留下的照片（别的相册）算已经做过，队列里只排本测试放的
        for photo in db.scalars(select(AlbumPhoto).where(AlbumPhoto.tags_at.is_(None))):
            photo.tags_at = photo.faces_at = utcnow()
        db.commit()
        album_id = album.id

    def add(faces_of: list[str], text: str = "无") -> int:
        with SessionLocal() as db:
            f = StoredFile(
                service="album",
                key=f"t/{os.urandom(8).hex()}.jpg",
                filename="a.jpg",
                content_type="image/jpeg",
                size=1000,
                uploader=f"resident:{owner.id}",
                status=UPLOAD_DONE,
            )
            db.add(f)
            db.flush()
            photo = AlbumPhoto(
                album_id=album_id,
                file_id=f.id,
                thumb_key=f.key + "_thumb.jpg",
                thumb_size=0,
                size=1000,
                width=4,
                height=3,
                sort_at=utcnow(),
                uploader_id=owner.id,
                uploader_name=owner.name,
            )
            db.add(photo)
            db.commit()
            who[photo.id] = [shot(n) for n in faces_of]
            said[photo.id] = text
            return photo.id

    def run() -> int:
        with SessionLocal() as db:
            count = 0
            while (photo := svc._next(db)) is not None:
                svc.analyze_one(db, object(), photo)  # type: ignore[arg-type]
                count += 1
            return count

    monkeypatch.setattr(svc, "DASHSCOPE_API_KEY", "test")
    return SimpleNamespace(add=add, run=run, album_id=album_id)


def consent(c, r: Resident, version: int = rules.FACE_CONSENT_VERSION):
    return c.post("/api/album/face/consent", json={"version": version}, headers=auth(r))


def test_only_manager_turns_on(c, people, scene):
    family = c.get("/api/album/face", headers=auth(people["family"])).json()
    assert family["on"] is False and family["can_manage"] is False and family["manager"] == "业主"
    assert family["items"] == list(rules.FACE_CONSENT_ITEMS)
    assert consent(c, people["family"]).status_code == 403
    assert consent(c, people["owner"], version=0).status_code == 409
    assert c.get("/api/album/people", headers=auth(people["owner"])).status_code == 400
    assert consent(c, people["owner"]).json() == {"on": True}
    status = c.get("/api/album/face", headers=auth(people["family"])).json()
    assert status["on"] is True and status["by"] == "人物业主"
    # 租户组是另一本相册，租户自己是户主
    tenant = c.get("/api/album/face", headers=auth(people["tenant"])).json()
    assert tenant["on"] is False and tenant["can_manage"] is True and tenant["manager"] == "租户"


def test_cluster_people(c, people, scene):
    plan = [["奶奶"]] * 6 + [["爸爸"]] * 5 + [["奶奶", "孙子"]] * 4 + [["爸爸", "孙子", "奶奶"]] * 3 + [["孙子"]]
    ids = [scene.add(p) for p in plan]
    scene.run()
    assert scene.run() == 0, "没开人物识别时不识别人脸"
    consent(c, people["owner"])
    assert scene.run() == len(ids)
    body = c.get("/api/album/people", headers=auth(people["family"])).json()
    counts = sorted(p["photos"] for p in body["items"])
    assert counts == [8, 8, 13], "三个人各归一个人物：奶奶 13 张、爸爸 8 张、孙子 8 张"
    assert body["others"] == []
    progress = c.get("/api/album/face", headers=auth(people["owner"])).json()["progress"]
    assert progress == {"done": len(ids), "total": len(ids)}
    grandma = max(body["items"], key=lambda p: p["photos"])
    photos = c.get(f"/api/album/photos?person={grandma['id']}", headers=auth(people["owner"])).json()["items"]
    assert len(photos) == 13
    # 别户看不到
    assert c.get(f"/api/album/people/{grandma['id']}", headers=auth(people["other"])).status_code == 400
    consent(c, people["other"])
    assert c.get(f"/api/album/people/{grandma['id']}", headers=auth(people["other"])).status_code == 404


def test_name_merge_and_not_this(c, people, scene):
    consent(c, people["owner"])
    a = [scene.add(["奶奶"]) for _ in range(3)]
    scene.run()
    # 爸爸的照片先当成另一个人物：再传几张，合并
    b = [scene.add(["爸爸"]) for _ in range(2)]
    scene.run()
    h = auth(people["family"])
    items = c.get("/api/album/people", headers=h).json()["items"]
    grandma = next(p for p in items if p["photos"] == 3)
    dad = next(p for p in items if p["photos"] == 2)
    assert c.patch(f"/api/album/people/{grandma['id']}", json={"name": "奶" * 11}, headers=h).status_code == 400
    assert c.patch(f"/api/album/people/{grandma['id']}", json={"name": "奶奶"}, headers=h).json()["name"] == "奶奶"
    merged = c.post(f"/api/album/people/{dad['id']}/merge", json={"into": grandma["id"]}, headers=h).json()
    assert merged["photos"] == 5 and merged["name"] == "奶奶"
    assert c.get(f"/api/album/people/{dad['id']}", headers=h).status_code == 404
    # 合错了：爸爸的照片一张张移出去，移出去的另成人物，不再归回奶奶
    for pid in b:
        assert c.delete(f"/api/album/people/{grandma['id']}/photos/{pid}", headers=h).status_code == 200
    assert c.get(f"/api/album/people/{grandma['id']}", headers=h).json()["photos"] == 3
    items = c.get("/api/album/people", headers=h).json()["items"]
    assert sorted(p["photos"] for p in items) == [2, 3], "移出的两张爸爸照片聚回一个人物"
    assert c.delete(f"/api/album/people/{grandma['id']}/photos/{b[0]}", headers=h).status_code == 404
    photos = c.get(f"/api/album/photos?person={grandma['id']}", headers=h).json()["items"]
    assert sorted(p["id"] for p in photos) == sorted(a)


def test_me_and_forget(c, people, scene):
    consent(c, people["owner"])
    for _ in range(3):
        scene.add(["孙子"])
    scene.add(["奶奶", "孙子"])
    scene.run()
    h = auth(people["family"])
    assert c.delete("/api/album/face/me", headers=h).status_code == 400
    kid = max(c.get("/api/album/people", headers=h).json()["items"], key=lambda p: p["photos"])
    me = c.patch(f"/api/album/people/{kid['id']}", json={"is_me": True}, headers=h).json()
    assert me["is_me"] is True and me["name"] == "人物家属"
    other = c.patch(f"/api/album/people/{kid['id']}", json={"is_me": True}, headers=auth(people["owner"]))
    assert other.status_code == 400, "别的家人已经标成自己了"
    assert c.get("/api/album/face", headers=h).json()["has_me"] is True
    assert c.delete("/api/album/face/me", headers=h).json() == {"deleted": 1}
    with SessionLocal() as db:
        assert db.get(AlbumPerson, kid["id"]) is None
        assert not db.scalars(select(AlbumFace).where(AlbumFace.person_id == kid["id"])).all()
        assert len(db.scalars(select(AlbumFace).where(AlbumFace.album_id == scene.album_id)).all()) == 1


def test_turn_off_clears_everything(c, people, scene):
    consent(c, people["owner"])
    for _ in range(3):
        scene.add(["奶奶", "爸爸"])
    scene.run()
    assert c.delete("/api/album/face", headers=auth(people["family"])).status_code == 403
    assert c.delete("/api/album/face", headers=auth(people["owner"])).json() == {"on": False}
    with SessionLocal() as db:
        assert not db.scalars(select(AlbumFace).where(AlbumFace.album_id == scene.album_id)).all()
        assert not db.scalars(select(AlbumPerson).where(AlbumPerson.album_id == scene.album_id)).all()
        photos = db.scalars(select(AlbumPhoto).where(AlbumPhoto.album_id == scene.album_id)).all()
        assert photos and all(p.faces_at is None for p in photos), "照片还在，识别记号清掉，重开时重新识别"
        album = db.get(Album, scene.album_id)
        assert album.face_on_at is None and album.face_by is None
    assert scene.run() == 0


def test_scene_tags(c, people, scene):
    a = scene.add([], "这是一家人在海边旅行，也算合影、风景、聚餐")
    b = scene.add([], "宠物")
    scene.add([], "无")
    d = scene.add([], "boom")
    assert scene.run() == 4
    h = auth(people["family"])
    tags = c.get("/api/album/tags", headers=h).json()
    assert tags["waiting"] == 0
    assert [(t["tag"], t["photos"]) for t in tags["items"]] == [
        ("旅行", 1),
        ("聚餐", 1),
        ("宠物", 1),
        ("风景", 1),
    ], "每张最多 3 个，按规则里的顺序挑"
    covers = [t["cover"].split("?")[0] for t in tags["items"]]  # 签名里带时间，只比文件
    assert len(set(covers[:3])) == 2, "旅行、聚餐只有同一张，封面只能重复；宠物另一张"
    trip = c.get("/api/album/photos?tag=旅行", headers=h).json()["items"]
    assert [p["id"] for p in trip] == [a]
    assert [p["id"] for p in c.get("/api/album/photos?tag=宠物", headers=h).json()["items"]] == [b]
    with SessionLocal() as db:
        failed = db.get(AlbumPhoto, d)
        assert failed.tags_at is not None and "超时" in failed.tags_error


def test_parse_tags():
    assert svc.parse_tags("生日、聚餐、美食、合影") == ["聚餐", "生日", "合影"]
    assert svc.parse_tags("无") == []


def test_nearest_needs_three_alike():
    vecs = np.vstack([shot("奶奶") for _ in range(5)])
    person, score = svc.nearest(shot("奶奶"), {1: vecs, 2: np.vstack([shot("爸爸")])})
    assert person == 1 and score > rules.FACE_SAME
    person, score = svc.nearest(shot("孙子"), {1: vecs})
    assert person is None and score < rules.FACE_SAME
