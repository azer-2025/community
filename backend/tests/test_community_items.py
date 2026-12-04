"""闲置短借真跑通（D-249）：发布 → 申请 → 同意 → 借出 → 归还；两个申请只有一个抢到。"""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "借还测试楼"))
    if building is None:
        building = Building(name="借还测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=89)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"139{suffix}2", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def three_neighbors():
    with SessionLocal() as db:
        a, b, d = _family(db, "主人"), _family(db, "邻居乙"), _family(db, "邻居丙")
        db.commit()
        for x in (a, b, d):
            db.refresh(x)
        return a, b, d


def publish(owner, title="博世家用电钻") -> int:
    r = c.post(
        "/api/community/items",
        headers=auth(owner),
        json={"title": title, "category": "tool", "description": "8 成新，附钻头", "price_fen": 1000},
    )
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_full_borrow_flow(three_neighbors):
    a, b, _ = three_neighbors
    item_id = publish(a)

    req = c.post(f"/api/community/items/{item_id}/request", headers=auth(b), json={"note": "周六用一天"})
    assert req.status_code == 200, req.text
    order_id = req.json()["id"]

    # 物品变成「有人申请」，别人不能再抢
    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "requested"

    assert c.post(f"/api/community/items/orders/{order_id}/agree", headers=auth(a)).json()["status"] == "agreed"
    assert c.post(f"/api/community/items/orders/{order_id}/borrow", headers=auth(a)).json()["status"] == "borrowed"
    assert c.post(f"/api/community/items/orders/{order_id}/return", headers=auth(a)).json()["status"] == "returned"

    # 归还后回到可借
    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "available"


def test_second_request_is_rejected(three_neighbors):
    a, b, d = three_neighbors
    item_id = publish(a, "露营帐篷")
    assert c.post(f"/api/community/items/{item_id}/request", headers=auth(b), json={}).status_code == 200
    second = c.post(f"/api/community/items/{item_id}/request", headers=auth(d), json={})
    assert second.status_code == 409, second.text


def test_owner_cannot_lend_to_self(three_neighbors):
    a, _, _ = three_neighbors
    item_id = publish(a, "折叠梯")
    assert c.post(f"/api/community/items/{item_id}/request", headers=auth(a), json={}).status_code == 409


def test_mine_shows_both_sides(three_neighbors):
    a, b, _ = three_neighbors
    item_id = publish(a, "婴儿推车")
    c.post(f"/api/community/items/{item_id}/request", headers=auth(b), json={})
    owner_view = c.get("/api/community/items/mine", headers=auth(a)).json()
    assert len(owner_view["incoming"]) == 1
    borrower_view = c.get("/api/community/items/mine", headers=auth(b)).json()
    assert len(borrower_view["borrowed"]) == 1
