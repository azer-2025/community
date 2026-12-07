from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.timeutil import cn_today


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="家庭规划测试楼")
        db.add(building)
        db.flush()
        mine, other = House(building=building, unit="1", room="0501"), House(building=building, unit="1", room="0502")
        rows = {
            "owner": Resident(house=mine, name="计划业主", phone="1981080001", relation="业主", activated=True),
            "family": Resident(house=mine, name="计划家属", phone="1981080002", relation="家属", activated=True),
            "tenant": Resident(house=mine, name="计划租户", phone="1981080003", relation="租户", activated=True),
            "other": Resident(house=other, name="计划邻居", phone="1981080004", relation="业主", activated=True),
        }
        db.add_all([mine, other, *rows.values()])
        db.commit()
        for row in rows.values():
            db.refresh(row)
        db.expunge_all()
        return rows


def auth(row: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(row.id, row.house_id)}"}


def plan_body(**changes):
    return {
        "request_key": "plan-request-001",
        "plan_on": (cn_today() + timedelta(days=3)).isoformat(),
        "title": "周末陪爸妈",
        "content": "周六上午去医院复查，下午一起去公园，晚上回家吃饭。",
    } | changes


def test_family_plan_shared_crud_and_idempotency(c, people):
    owner, family = auth(people["owner"]), auth(people["family"])
    body = plan_body()
    created = c.post("/api/family-plans", json=body, headers=owner)
    assert created.status_code == 201, created.text
    plan = created.json()
    assert plan["title"] == "周末陪爸妈"
    replay = c.post(
        "/api/family-plans",
        json=body | {"title": "不会覆盖原计划"},
        headers=owner,
    )
    assert replay.status_code == 201 and replay.json()["id"] == plan["id"]
    assert len(c.get("/api/family-plans", headers=owner).json()["items"]) == 1

    url = f"/api/family-plans/{plan['id']}"
    shared = c.get(url, headers=family)
    assert shared.status_code == 200 and shared.json()["content"] == body["content"]
    changed = c.put(
        url,
        json={
            "plan_on": (cn_today() + timedelta(days=4)).isoformat(),
            "title": "周末陪爸妈复查",
            "content": "上午复查，下午带他们去公园。",
        },
        headers=family,
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["id"] == plan["id"]
    assert changed.json()["title"] == "周末陪爸妈复查"
    assert c.get("/api/family-plans", headers=owner).json()["items"][0]["content"].startswith("上午复查")

    for person in ("tenant", "other"):
        denied = auth(people[person])
        assert c.get("/api/family-plans", headers=denied).json() == {"items": []}
        assert c.get(url, headers=denied).status_code == 404
        assert c.put(url, json=body, headers=denied).status_code == 404
        assert c.delete(url, headers=denied).status_code == 404

    assert c.delete(url, headers=owner).status_code == 204
    assert c.get(url, headers=family).status_code == 404


def test_family_plan_validation(c, people):
    headers = auth(people["owner"])
    for invalid in [
        plan_body(title="   "),
        plan_body(content="   "),
        plan_body(plan_on="明天"),
        plan_body(title="计" * 61),
        plan_body(content="计" * 2_001),
    ]:
        response = c.post("/api/family-plans", json=invalid, headers=headers)
        assert response.status_code in (400, 422), response.text
    assert c.get("/api/family-plans").status_code == 401
