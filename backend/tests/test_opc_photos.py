"""手艺人自己传信息（D-149）：直传本人照片、作品、资质证书，草稿 → 提交主页挂上、排序、删；从业年限、服务范围；
证书照片邻居看不到、只看到「已核验证书」；已上线的只删照片、调顺序不用重新审核，加了新照片要重新审核；演示数据补灌。"""

import pytest
from community_fixtures import fake_storage, jpeg, upload
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.opc import OpcPhoto, OpcStudio
from app.models.staff import Staff
from app.rules.opc import WORKS_MAX, YEARS_MAX
from app.security import create_resident_token, create_token


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="能人照片楼")
        db.add(building)
        db.flush()
        rows = {}
        for i, key in enumerate(("me", "nb", "other")):
            house = House(building=building, unit="2", room=f"0{i + 1}02")
            db.add(house)
            db.flush()
            rows[key] = Resident(house=house, name=f"能人{key}", phone=f"1995577000{i}", activated=True)
            db.add(rows[key])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


@pytest.fixture(scope="module")
def cs() -> dict[str, str]:
    with SessionLocal() as db:
        s = Staff(username="opc-photo-cs", name="运营", role="cs", password_hash="x")
        db.add(s)
        db.commit()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    with TestClient(app) as client_:
        yield client_


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def photo(c, who: Resident, kind: str) -> int:
    fid = upload(c, "/api/opc/uploads", auth(who), jpeg(900, 1200))
    r = c.post("/api/opc/photos", json={"file_id": fid, "kind": kind}, headers=auth(who))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["kind"] == kind and body["url"].startswith("mem://") and body["thumb"] != body["url"]
    return body["id"]


STUDIO = {
    "name": "小周木工",
    "field": "craft",
    "intro": "做了 12 年木工，修桌椅、做小书架。",
    "available": "周末",
    "services": [{"name": "修桌椅", "price": "30 元起"}],
    "tags": [],
}


def test_photos_years_scopes_and_review(c, people, cs):
    me, nb, other = people["me"], people["nb"], people["other"]
    meta = c.get("/api/opc/meta", headers=auth(me)).json()
    assert meta["scopes"] == {"home": "上门", "shop": "到店", "online": "线上"}
    assert meta["limits"]["works"] == WORKS_MAX and meta["limits"]["photo_mb"] == 15

    # 格式不对在申请直传时就拦
    bad = c.post(
        "/api/opc/uploads", json={"filename": "a.gif", "content_type": "image/gif", "size": 10}, headers=auth(me)
    )
    assert bad.status_code in (400, 415)

    avatar = photo(c, me, "avatar")
    works = [photo(c, me, "work") for _ in range(3)]
    cert = photo(c, me, "cert")
    spare = photo(c, me, "work")
    assert c.delete(f"/api/opc/photos/{spare}", headers=auth(other)).status_code == 404, "别人的照片删不了"
    assert c.delete(f"/api/opc/photos/{spare}", headers=auth(me)).status_code == 204

    # 换本人照片：上一张草稿自动作废（同类草稿不超上限）
    avatar2 = photo(c, me, "avatar")
    with SessionLocal() as db:
        assert db.get(OpcPhoto, avatar) is None and db.get(OpcPhoto, avatar2) is not None

    put = lambda body, who=me: c.put("/api/opc/studio", json=STUDIO | body, headers=auth(who))  # noqa: E731
    pics = {"avatar": avatar2, "works": works, "certs": [cert]}
    assert put({"years": YEARS_MAX + 1, "photos": pics}).status_code == 400
    assert put({"scopes": ["home", "fly"], "photos": pics}).status_code == 400
    assert put({"photos": pics | {"works": [*works, works[0]]}}).status_code == 400, "重复的照片"
    assert put({"photos": pics | {"works": [cert]}}).status_code == 404, "证书不能当作品"
    other_work = photo(c, other, "work")
    assert put({"photos": pics | {"works": [other_work]}}).status_code == 404, "别人的照片挂不上"

    mine = put({"years": 12, "scopes": ["shop", "home", "home"], "photos": pics}).json()
    assert mine["status"] == "pending" and mine["years"] == 12
    assert mine["scopes"] == ["home", "shop"] and mine["scope_names"] == ["上门", "到店"], "去重、按规则顺序"
    assert [w["id"] for w in mine["works"]] == works and mine["avatar"]["id"] == avatar2
    assert [x["id"] for x in mine["certs"]] == [cert] and mine["cert"] is False, "没审核过不算已核验"
    sid = mine["id"]
    assert c.delete(f"/api/opc/photos/{works[0]}", headers=auth(me)).status_code == 409, "挂上的在表单里去掉"

    # 后台审核能看到证书照片
    item = next(s for s in c.get("/api/opc/admin/studios", headers=cs).json()["items"] if s["id"] == sid)
    assert [x["id"] for x in item["certs"]] == [cert]
    c.post(f"/api/opc/admin/studios/{sid}/review", json={"approve": True}, headers=cs)

    # 邻居看：有头像、作品、年限、服务范围、「已核验证书」，看不到证书照片
    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb)).json()
    assert shown["avatar"]["id"] == avatar2 and len(shown["works"]) == 3 and shown["years"] == 12
    assert shown["cert"] is True and "certs" not in shown
    assert cert not in [p["id"] for p in shown["works"]]
    listed = next(s for s in c.get("/api/opc/studios", headers=auth(nb)).json() if s["id"] == sid)
    assert listed["avatar"] is not None and "certs" not in listed

    # 已上线：只删一张作品、调顺序，不用重新审核
    trimmed = put({"years": 12, "scopes": ["home", "shop"], "photos": pics | {"works": [works[2], works[0]]}}).json()
    assert trimmed["status"] == "approved" and [w["id"] for w in trimmed["works"]] == [works[2], works[0]]
    with SessionLocal() as db:
        assert db.get(OpcPhoto, works[1]) is None, "去掉的照片删了"
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb)).status_code == 200
    # 不带 photos：照片不动
    same = put({"years": 12, "scopes": ["home", "shop"]}).json()
    assert same["status"] == "approved" and len(same["works"]) == 2

    # 加一张新作品：要重新审核，审核期间邻居看不到
    new = photo(c, me, "work")
    more = put({"years": 12, "scopes": ["home", "shop"], "photos": pics | {"works": [works[2], works[0], new]}}).json()
    assert more["status"] == "pending"
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb)).status_code == 404
    c.post(f"/api/opc/admin/studios/{sid}/review", json={"approve": True}, headers=cs)

    # 改了年限也要重新审核；去掉证书后「已核验证书」没了
    redo = put({"years": 13, "scopes": ["home", "shop"], "photos": pics | {"works": [new], "certs": []}}).json()
    assert redo["status"] == "pending"
    c.post(f"/api/opc/admin/studios/{sid}/review", json={"approve": True}, headers=cs)
    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb)).json()
    assert shown["cert"] is False and [w["id"] for w in shown["works"]] == [new]

    # 作品最多 9 张
    too_many = [photo(c, me, "work") for _ in range(WORKS_MAX)]
    assert put({"photos": {"works": [new, *too_many]}}).status_code == 400


def test_backfill(c, people, monkeypatch, tmp_path):
    """补灌：给演示手艺人补年限和服务范围；有 DEMO_PHOTOS_DIR 时给挑好的几位补作品照片，跑两次不重复。"""
    from app.seed import opc as seed

    with SessionLocal() as db:
        assert db.query(OpcStudio).filter(OpcStudio.name == "光影小陈摄影").count() == 0, "测试库没灌演示数据"
        db.add(
            OpcStudio(resident_id=people["nb"].id, name="光影小陈摄影", field="media", intro="拍照", status="approved")
        )
        db.commit()
    for name in seed.EXTRA["光影小陈摄影"][2]:
        (tmp_path / f"{name}.jpg").write_bytes(jpeg(640, 480))
    monkeypatch.setattr(seed, "DEMO_PHOTOS_DIR", tmp_path)
    with SessionLocal() as db:
        assert "1 位的作品照片" in seed.backfill(db)
        studio = db.query(OpcStudio).filter(OpcStudio.name == "光影小陈摄影").one()
        assert studio.scopes == ["home", "shop"]
        n = db.query(OpcPhoto).filter(OpcPhoto.studio_id == studio.id, OpcPhoto.kind == "work").count()
        assert n == len(seed.EXTRA["光影小陈摄影"][2])
        assert "0 位的作品照片" in seed.backfill(db)
        assert db.query(OpcPhoto).filter(OpcPhoto.studio_id == studio.id).count() == n
