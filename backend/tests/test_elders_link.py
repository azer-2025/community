"""老人档案关联居民档案、给用药和问诊用的接口（D-208）。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder
from app.models.houses import House, Resident
from app.services import elders

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def mgr(c):
    token = c.post("/api/auth/login", json={"username": "guanjia", "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def body(house_id: int, resident_id: int | None, contacts: list[str], signed: bool = True) -> dict:
    return {
        "house_id": house_id,
        "resident_id": resident_id,
        "name": "关联测试老人",
        "age": 80,
        "consent_signed": signed,
        "contacts": [{"name": f"家属{i}", "phone": p, "relation": "女儿"} for i, p in enumerate(contacts)],
    }


def test_seeded_elders_linked(c):
    with SessionLocal() as db:
        linked = db.scalars(select(Elder).where(Elder.resident_id.is_not(None))).all()
        assert len(linked) == 6
        for e in linked:
            me = db.get(Resident, e.resident_id)
            assert (me.house_id, me.name, me.phone) == (e.house_id, e.name, e.phone)


def test_link_checks(c, mgr):
    with SessionLocal() as db:
        houses = db.scalars(select(House).order_by(House.id.desc()).limit(2)).all()
        here, there = (h.residents[0].id for h in houses)
        house_id = houses[0].id
        taken = db.scalars(select(Elder).where(Elder.resident_id.is_not(None))).first()
    r = c.post("/api/elders", json=body(house_id, there, ["13700000001"]), headers=mgr)
    assert (r.status_code, r.json()["detail"]) == (400, "选的居民不在这套房屋的居民档案里")
    r = c.post("/api/elders", json=body(taken.house_id, taken.resident_id, ["13700000001"]), headers=mgr)
    assert r.status_code == 400 and r.json()["detail"].endswith(f"已经关联了另一份老人档案（{taken.name}）")
    e = c.post("/api/elders", json=body(house_id, here, ["13700000001"]), headers=mgr).json()
    assert e["resident_id"] == here
    # 保存自己不算重复；不传就是取消关联
    again = c.put(f"/api/elders/{e['id']}", json=body(house_id, here, ["13700000001"]), headers=mgr).json()
    assert again["resident_id"] == here
    assert (
        c.put(f"/api/elders/{e['id']}", json=body(house_id, None, ["13700000001"]), headers=mgr).json()["resident_id"]
        is None
    )


def test_interfaces_for_medication_and_health(c, mgr):
    with SessionLocal() as db:
        houses = db.scalars(select(House).order_by(House.id.desc()).limit(3)).all()
        old = houses[0].residents[0]
        child = houses[1].residents[0]  # 住别的户的子女，手机号登记成家属联系人
        stranger = houses[2].residents[0]
        old_id, child_id, stranger_id, house_id, child_phone = old.id, child.id, stranger.id, old.house_id, child.phone
        for e in db.scalars(select(Elder).where(Elder.resident_id == old_id)):
            e.resident_id = None
        db.commit()
    e = c.post("/api/elders", json=body(house_id, old_id, [child_phone, "13700000002"], signed=False), headers=mgr)
    with SessionLocal() as db:
        assert elders.elder_of(db, old_id).id == e.json()["id"]
        assert [x.phone for x in elders.family_contacts(db, old_id)] == [child_phone, "13700000002"]
        assert elders.family_contacts(db, stranger_id) == []
        # 没签授权书：登记了家属也不算授权
        assert not elders.is_authorized_family(db, old_id, child_id)
        assert elders.authorized_elders(db, child_id) == []
    c.put(f"/api/elders/{e.json()['id']}", json=body(house_id, old_id, [child_phone], signed=True), headers=mgr)
    with SessionLocal() as db:
        assert elders.is_authorized_family(db, old_id, child_id)
        assert not elders.is_authorized_family(db, old_id, stranger_id)
        assert not elders.is_authorized_family(db, stranger_id, child_id)  # 对方没有老人档案
        assert [r.id for r in elders.authorized_elders(db, child_id)] == [old_id]
