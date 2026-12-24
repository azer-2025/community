"""评价与核销（D-256）：买到的闲置能评、做完的达人服务能评、报名过的活动能评；后台能核销。"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from workflow_helpers import approve_item

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.notices import Notice
from app.models.staff import Staff
from app.security import create_resident_token, create_token
from app.timeutil import utcnow

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "评价测试楼"))
    if building is None:
        building = Building(name="评价测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=88)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"199{suffix}5", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def staff_auth(db) -> dict:
    staff = db.scalar(select(Staff).where(Staff.username == "review-test-manager"))
    if staff is None:
        staff = Staff(
            username="review-test-manager", name="评价测试管家", role="manager", active=True, password_hash="x"
        )
        db.add(staff)
        db.commit()
        db.refresh(staff)
    return {"Authorization": f"Bearer {create_token(staff.id, staff.token_version)}"}


@pytest.fixture
def pair():
    with SessionLocal() as db:
        seller, buyer = _family(db, "卖家"), _family(db, "买家")
        db.commit()
        for x in (seller, buyer):
            db.refresh(x)
        return seller, buyer


def sell_one(seller, buyer) -> int:
    """挂一件、买下、成交，返回订单 id。"""
    item_id = c.post(
        "/api/community/items",
        headers=auth(seller),
        json={"title": "落地灯", "category": "appliance", "description": "", "price_fen": 6000},
    ).json()["id"]
    approve_item(c, item_id)
    order_id = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={}).json()["id"]
    info = c.get(f"/api/community/items/orders/{order_id}/payment", headers=auth(buyer)).json()
    assert info["need_pay"] and info["payment"]["prepay"]["mock_pay"]
    assert c.post(info["payment"]["prepay"]["mock_pay"], headers=auth(buyer)).status_code == 200
    c.post(f"/api/community/items/orders/{order_id}/agree", headers=auth(seller))
    c.post(f"/api/community/items/orders/{order_id}/complete", headers=auth(seller))
    return order_id


def test_review_item_once(pair):
    seller, buyer = pair
    order_id = sell_one(seller, buyer)

    r = c.post(
        "/api/community/reviews",
        headers=auth(buyer),
        json={"target_type": "item", "target_id": order_id, "rating": 5, "text": "很新，人也好"},
    )
    assert r.status_code == 200, r.text

    again = c.post(
        "/api/community/reviews",
        headers=auth(buyer),
        json={"target_type": "item", "target_id": order_id, "rating": 4, "text": "再评一次"},
    )
    assert again.status_code == 409

    listed = c.get(f"/api/community/reviews?target_type=item&target_id={order_id}").json()
    assert listed["summary"]["count"] == 1
    assert listed["summary"]["rating"] == 5
    assert listed["items"][0]["from_name"] == "买家"


def test_cannot_review_someone_elses_order(pair):
    seller, buyer = pair
    order_id = sell_one(seller, buyer)
    r = c.post(
        "/api/community/reviews",
        headers=auth(seller),
        json={"target_type": "item", "target_id": order_id, "rating": 5, "text": ""},
    )
    assert r.status_code == 403


def test_review_needs_finished_deal(pair):
    seller, buyer = pair
    item_id = c.post(
        "/api/community/items", headers=auth(seller), json={"title": "椅子", "category": "other", "price_fen": 1000}
    ).json()["id"]
    approve_item(c, item_id)
    order_id = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={}).json()["id"]
    r = c.post(
        "/api/community/reviews",
        headers=auth(buyer),
        json={"target_type": "item", "target_id": order_id, "rating": 4, "text": ""},
    )
    assert r.status_code == 409


def test_activity_checkin_and_review(pair):
    _, buyer = pair
    with SessionLocal() as db:
        start = utcnow() + timedelta(hours=5)
        notice = Notice(
            kind="activity",
            title="核销测试活动",
            body="",
            place="活动室",
            start_at=start,
            end_at=start + timedelta(hours=2),
            capacity=10,
            published=True,
        )
        db.add(notice)
        db.commit()
        notice_id = notice.id
        staff = staff_auth(db)

    assert c.post(f"/api/community/notices/{notice_id}/signup", headers=auth(buyer)).status_code == 200

    signups = c.get(f"/api/notices/{notice_id}/signups", headers=staff).json()
    assert any(s["resident_id"] == buyer.id and s["checked_in_at"] is None for s in signups)

    done = c.post(f"/api/notices/{notice_id}/signups/{buyer.id}/checkin", headers=staff)
    assert done.status_code == 200 and done.json()["checked_in_at"]

    signups = c.get(f"/api/notices/{notice_id}/signups", headers=staff).json()
    assert any(s["resident_id"] == buyer.id and s["checked_in_at"] for s in signups)

    r = c.post(
        "/api/community/reviews",
        headers=auth(buyer),
        json={"target_type": "activity", "target_id": notice_id, "rating": 4, "text": "挺好"},
    )
    assert r.status_code == 200, r.text
