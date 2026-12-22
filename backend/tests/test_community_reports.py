"""举报与内容检查（D-258，B 方案）：闲置 3 人举报自动下架；达人只提醒、不下架；词表拦发布。"""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from workflow_helpers import approve_item

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "举报测试楼"))
    if building is None:
        building = Building(name="举报测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=88)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"199{suffix}4", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def crowd():
    with SessionLocal() as db:
        owner = _family(db, "卖家")
        a, b, d = _family(db, "甲"), _family(db, "乙"), _family(db, "丙")
        db.commit()
        for x in (owner, a, b, d):
            db.refresh(x)
        return owner, a, b, d


def publish(owner, title="旧风扇") -> int:
    r = c.post(
        "/api/community/items",
        headers=auth(owner),
        json={"title": title, "category": "appliance", "description": "", "price_fen": 2000},
    )
    assert r.status_code == 200, r.text
    approve_item(c, r.json()["id"])
    return r.json()["id"]


def test_item_hidden_after_three_reports(crowd):
    owner, a, b, d = crowd
    item_id = publish(owner)

    for who in (a, b, d):
        r = c.post(
            "/api/community/reports",
            headers=auth(who),
            json={"target_type": "item", "target_id": item_id, "reason": "fake"},
        )
        assert r.status_code == 200, r.text

    last = c.post(
        "/api/community/reports", headers=auth(d), json={"target_type": "item", "target_id": item_id, "reason": "ad"}
    )
    assert last.status_code == 409  # 同一个人不能重复报

    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert item_id not in listed  # 3 人报完自动下架


def test_talent_not_auto_hidden(crowd):
    owner, a, b, d = crowd
    r = c.post(
        "/api/community/talents/apply", headers=auth(owner), json={"skills": ["housekeeping"], "price_fen": 5000}
    )
    talent_id = r.json()["id"]
    with SessionLocal() as db:
        from app.models.staff import Staff
        from app.security import create_token

        staff = db.scalar(select(Staff).where(Staff.username == "report-test-manager"))
        if staff is None:
            staff = Staff(
                username="report-test-manager", name="举报测试管家", role="manager", active=True, password_hash="x"
            )
            db.add(staff)
            db.commit()
            db.refresh(staff)
        staff_headers = {"Authorization": f"Bearer {create_token(staff.id, staff.token_version)}"}
    assert (
        c.post(f"/api/community/talents/{talent_id}/review", json={"ok": True}, headers=staff_headers).status_code
        == 200
    )

    for who in (a, b, d):
        c.post(
            "/api/community/reports",
            headers=auth(who),
            json={"target_type": "talent", "target_id": talent_id, "reason": "other"},
        )

    # B 方案：达人不能被自动下架，仍然可约
    rows = c.get("/api/community/talents").json()
    assert any(t["id"] == talent_id for t in rows)

    # 物业能在后台看到这条举报并手动下架
    res = c.get("/api/community/admin/reports", headers=staff_headers)
    assert res.status_code == 200, res.text
    reports = res.json()
    assert any(r["target_type"] == "talent" and r["target_id"] == talent_id for r in reports)
    off = c.post(f"/api/community/admin/reports/talent/{talent_id}", json={"hide": True}, headers=staff_headers)
    assert off.status_code == 200
    assert all(t["id"] != talent_id for t in c.get("/api/community/talents").json())


def test_banned_words_block_publish(crowd):
    owner, _, _, _ = crowd
    r = c.post(
        "/api/community/items",
        headers=auth(owner),
        json={"title": "加微信 便宜卖", "category": "other", "description": "", "price_fen": 100},
    )
    assert r.status_code == 400
    assert "改一改" in r.json()["message"]


def test_bad_reason_rejected(crowd):
    owner, a, _, _ = crowd
    item_id = publish(owner, "旧电视")
    r = c.post(
        "/api/community/reports",
        headers=auth(a),
        json={"target_type": "item", "target_id": item_id, "reason": "not-a-reason"},
    )
    assert r.status_code == 400
