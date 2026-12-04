"""社区活动真跑通（D-249）：报名占名额、满员进候补、取消后候补转正、主办方核销。

只在 HTTP 层验，造数直接写库（居民 + 活动），不依赖前端。
"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityEventSignup
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.timeutil import utcnow

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "活动测试楼"))
    if building is None:
        building = Building(name="活动测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=89)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"139{suffix}1", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def two_neighbors():
    with SessionLocal() as db:
        a = _family(db, "发起人")
        b = _family(db, "邻居")
        db.commit()
        db.refresh(a)
        db.refresh(b)
        return a, b


def make_event(host, capacity: int, title: str = "亲子手工") -> int:
    start = utcnow() + timedelta(days=2)
    r = c.post(
        "/api/community/events",
        headers=auth(host),
        json={
            "title": title,
            "body": "一起做兔子灯",
            "place": "小区活动室",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "capacity": capacity,
        },
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_signup_really_takes_a_slot(two_neighbors):
    a, b = two_neighbors
    event_id = make_event(a, capacity=2)

    r = c.post(f"/api/community/events/{event_id}/signup", headers=auth(b), json={})
    assert r.status_code == 200 and r.json()["status"] == "signed"

    detail = c.get(f"/api/community/events/{event_id}").json()
    assert detail["joined"] == 1
    assert [s["resident_id"] for s in detail["signups"]] == [b.id]

    # 重复报名：不再加人
    again = c.post(f"/api/community/events/{event_id}/signup", headers=auth(b), json={})
    assert again.json()["already"] is True
    assert c.get(f"/api/community/events/{event_id}").json()["joined"] == 1


def test_full_event_puts_next_person_on_waitlist(two_neighbors):
    a, b = two_neighbors
    event_id = make_event(a, capacity=1)

    assert c.post(f"/api/community/events/{event_id}/signup", headers=auth(a), json={}).json()["status"] == "signed"
    second = c.post(f"/api/community/events/{event_id}/signup", headers=auth(b), json={})
    assert second.json()["status"] == "waitlist"
    assert c.get(f"/api/community/events/{event_id}").json()["joined"] == 1


def test_cancel_promotes_first_waitlist(two_neighbors):
    a, b = two_neighbors
    event_id = make_event(a, capacity=1)

    c.post(f"/api/community/events/{event_id}/signup", headers=auth(a), json={})
    c.post(f"/api/community/events/{event_id}/signup", headers=auth(b), json={})

    r = c.delete(f"/api/community/events/{event_id}/signup", headers=auth(a))
    assert r.status_code == 200 and r.json()["promoted"] == b.id

    with SessionLocal() as db:
        row = db.scalar(
            select(CommunityEventSignup).where(
                CommunityEventSignup.event_id == event_id, CommunityEventSignup.resident_id == b.id
            )
        )
        assert row.status == "signed"
    assert c.get(f"/api/community/events/{event_id}").json()["joined"] == 1


def test_checkin_marks_attended(two_neighbors):
    a, b = two_neighbors
    event_id = make_event(a, capacity=5)
    c.post(f"/api/community/events/{event_id}/signup", headers=auth(b), json={})

    r = c.post(f"/api/community/events/{event_id}/checkin", json={"resident_id": b.id})
    assert r.status_code == 200 and r.json()["status"] == "checked_in"
