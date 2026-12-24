"""闲置转让真跑通（D-251）：发布 → 我想要 → 卖家同意 → 成交；私信不暴露手机号。"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from workflow_helpers import approve_item

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.services import payments
from app.timeutil import utcnow

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "闲置转让楼"))
    if building is None:
        building = Building(name="闲置转让楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=88)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"199{suffix}7", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def three():
    with SessionLocal() as db:
        seller, b1, b2 = _family(db, "卖家"), _family(db, "买家甲"), _family(db, "买家乙")
        db.commit()
        for x in (seller, b1, b2):
            db.refresh(x)
        return seller, b1, b2


def publish(owner, title="博世家用电钻", price_fen=8000) -> int:
    r = c.post(
        "/api/community/items",
        headers=auth(owner),
        json={"title": title, "category": "tool", "description": "8 成新，附钻头", "price_fen": price_fen},
    )
    assert r.status_code == 200, r.text
    approve_item(c, r.json()["id"])
    return r.json()["id"]


def pay_order(buyer, order_id: int) -> dict:
    info = c.get(f"/api/community/items/orders/{order_id}/payment", headers=auth(buyer)).json()
    assert info["need_pay"] and info["payment"]["prepay"]["mock_pay"], info
    paid = c.post(info["payment"]["prepay"]["mock_pay"], headers=auth(buyer))
    assert paid.status_code == 200, paid.text
    return c.get(f"/api/community/items/orders/{order_id}/payment", headers=auth(buyer)).json()


def test_sell_through_flow(three):
    seller, buyer, _ = three
    item_id = publish(seller)

    want = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={"note": "我来拿"})
    assert want.status_code == 200, want.text
    order_id = want.json()["id"]
    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "requested"
    assert c.post(f"/api/community/items/orders/{order_id}/agree", headers=auth(seller)).status_code == 409
    pay_order(buyer, order_id)

    assert c.post(f"/api/community/items/orders/{order_id}/agree", headers=auth(seller)).json()["status"] == "agreed"
    done = c.post(f"/api/community/items/orders/{order_id}/complete", headers=auth(seller))
    assert done.json()["status"] == "sold"
    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "sold"


def test_second_buyer_is_rejected(three):
    seller, b1, b2 = three
    item_id = publish(seller, "露营帐篷")
    assert c.post(f"/api/community/items/{item_id}/request", headers=auth(b1), json={}).status_code == 200
    assert c.post(f"/api/community/items/{item_id}/request", headers=auth(b2), json={}).status_code == 409


def test_seller_cannot_buy_own_item(three):
    seller, _, _ = three
    item_id = publish(seller, "折叠梯")
    assert c.post(f"/api/community/items/{item_id}/request", headers=auth(seller), json={}).status_code == 409


def test_private_messages_both_ways_and_no_phone(three):
    seller, buyer, _ = three
    item_id = publish(seller, "婴儿推车")

    sent = c.post(f"/api/community/items/{item_id}/messages", headers=auth(buyer), json={"body": "还在吗？"})
    assert sent.status_code == 200, sent.text

    box = c.get(f"/api/community/items/{item_id}/messages", headers=auth(seller)).json()
    assert [m["body"] for m in box] == ["还在吗？"]
    assert box[0]["from_me"] is False
    assert (
        c.post(f"/api/community/items/{item_id}/messages", headers=auth(seller), json={"body": "在的"}).status_code
        == 200
    )

    mine = c.get(f"/api/community/items/{item_id}/messages", headers=auth(buyer)).json()
    assert [m["body"] for m in mine] == ["还在吗？", "在的"]
    blob = str(mine)
    assert "phone" not in blob and buyer.phone not in blob and seller.phone not in blob


def test_threads_and_mine(three):
    seller, buyer, _ = three
    item_id = publish(seller, "小学课外书")
    c.post(f"/api/community/items/{item_id}/messages", headers=auth(buyer), json={"body": "多少钱"})
    threads = c.get("/api/community/items/threads", headers=auth(seller)).json()
    assert any(t["item_id"] == item_id for t in threads)
    mine = c.get("/api/community/items/mine", headers=auth(seller)).json()
    assert any(i["id"] == item_id for i in mine["mine"])


def test_owner_can_take_off(three):
    seller, buyer, _ = three
    item_id = publish(seller, "旧台灯")
    assert c.post(f"/api/community/items/{item_id}/off", headers=auth(buyer)).status_code == 403
    assert c.post(f"/api/community/items/{item_id}/off", headers=auth(seller)).json()["status"] == "off"
    listed = {i["id"]: i for i in c.get("/api/community/items").json()}
    assert item_id not in listed


def test_unread_for_sidebar(three):
    """有人联系我时，未读汇总里能看到是谁、哪件东西（侧边栏和首页提醒用）。"""
    seller, buyer, _ = three
    item_id = publish(seller, "扫地机器人")
    c.post(f"/api/community/items/{item_id}/messages", headers=auth(buyer), json={"body": "能便宜点吗"})

    box = c.get("/api/community/unread", headers=auth(seller)).json()
    assert box["item_messages"] >= 1
    assert box["latest_item"]["item_id"] == item_id
    assert box["latest_item"]["body"] == "能便宜点吗"
    assert box["latest_item"]["from_name"]

    # 读掉之后未读减少
    c.get(f"/api/community/items/{item_id}/messages", headers=auth(seller))
    after = c.get("/api/community/unread", headers=auth(seller)).json()
    assert after["item_messages"] == 0


def test_item_detail_counts_views(three):
    """单品详情能取到，浏览数会 +1（D-316）。"""
    owner, a, _ = three
    created = c.post(
        "/api/community/items",
        headers=auth(owner),
        json={"title": "详情测试", "category": "tool", "price_fen": 100, "kind": "goods"},
    ).json()
    approve_item(c, created["id"])
    first = c.get(f"/api/community/items/{created['id']}", headers=auth(a)).json()
    assert first["title"] == "详情测试"
    assert first["view_count"] == 1
    second = c.get(f"/api/community/items/{created['id']}", headers=auth(a)).json()
    assert second["view_count"] == 2
    assert second["favorited"] is False


def test_edit_and_relist(three):
    """编辑自己的闲置后重新上架；下架后能再上架（D-318）。"""
    seller, buyer, _ = three
    item_id = publish(seller, "旧自行车")
    assert c.put(f"/api/community/items/{item_id}", headers=auth(buyer), json={"title": "改"}).status_code == 403
    edited = c.put(
        f"/api/community/items/{item_id}",
        headers=auth(seller),
        json={"title": "旧自行车（可小刀）", "price_fen": 8000},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["title"] == "旧自行车（可小刀）"
    assert edited.json()["price_fen"] == 8000
    assert c.post(f"/api/community/items/{item_id}/off", headers=auth(seller)).json()["status"] == "off"
    back = c.post(f"/api/community/items/{item_id}/on", headers=auth(seller))
    assert back.status_code == 200, back.text
    assert back.json()["status"] == "pending"
    approve_item(c, item_id, 3)
    assert any(i["id"] == item_id for i in c.get("/api/community/items").json())


def test_search_and_sort(three):
    """关键词搜索与价格排序（D-321）。"""
    seller, _, _ = three
    cheap = publish(seller, "便宜台灯", price_fen=1000)
    pricey = publish(seller, "贵台灯", price_fen=99900)
    found = c.get("/api/community/items?q=台灯", headers=auth(seller)).json()
    ids = [x["id"] for x in found]
    assert cheap in ids and pricey in ids
    sorted_ids = [x["id"] for x in c.get("/api/community/items?q=台灯&sort=cheap", headers=auth(seller)).json()]
    assert sorted_ids.index(cheap) < sorted_ids.index(pricey)


def test_property_review_before_sale(three):
    from workflow_helpers import manager

    owner, buyer, _ = three
    data = c.post("/api/community/items", headers=auth(owner), json={"title": "儿童车", "category": "other"}).json()
    assert data["status"] == "pending"
    key = data["id"]
    url = f"/api/community/items/{key}"
    review = f"/api/property/items/{key}"
    assert c.get(url, headers=auth(buyer)).status_code == 404
    assert c.post(url + "/request", headers=auth(buyer), json={}).status_code == 409
    assert c.post(review, headers=auth(owner), json={"ok": True, "version": 1}).status_code in (401, 403)
    rows = c.get("/api/property/items", headers=manager()).json()
    assert any(x["id"] == key and x["version"] == 1 for x in rows)
    assert c.post(review, headers=manager(), json={"ok": False, "note": "补充说明", "version": 1}).status_code == 200
    assert c.get(url, headers=auth(owner)).json()["review_note"] == "补充说明"
    assert c.put(url, headers=auth(owner), json={"title": "儿童自行车"}).json()["status"] == "pending"
    assert c.post(review, headers=manager(), json={"ok": True, "version": 1}).status_code == 409
    approve_item(c, key, 2)
    assert c.get(url, headers=auth(buyer)).status_code == 200


def test_free_item_needs_no_payment(three):
    seller, buyer, _ = three
    item_id = publish(seller, "免费纸箱", price_fen=0)
    want = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={})
    assert want.status_code == 200, want.text
    order = want.json()
    assert order["pay_status"] == "none" and order["need_pay"] is False
    assert c.get(f"/api/community/items/orders/{order['id']}/payment", headers=auth(buyer)).json()["need_pay"] is False
    assert c.post(f"/api/community/items/orders/{order['id']}/agree", headers=auth(seller)).json()["status"] == "agreed"


def test_paid_item_cancel_refunds(three):
    seller, buyer, _ = three
    item_id = publish(seller, "落地扇")
    order = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={}).json()
    paid = pay_order(buyer, order["id"])
    assert paid["pay_status"] == "paid"
    assert c.post(f"/api/community/items/orders/{order['id']}/agree", headers=auth(seller)).json()["status"] == "agreed"
    cancelled = c.post(f"/api/community/items/orders/{order['id']}/cancel", headers=auth(buyer))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    refunded = c.get(f"/api/community/items/orders/{order['id']}/payment", headers=auth(buyer)).json()
    assert refunded["pay_status"] == "refunded" and refunded["need_pay"] is False
    listed = {item["id"]: item for item in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "available"


def test_seller_reject_refunds(three):
    seller, buyer, _ = three
    item_id = publish(seller, "折叠桌")
    order = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={}).json()
    pay_order(buyer, order["id"])
    rejected = c.post(f"/api/community/items/orders/{order['id']}/reject", headers=auth(seller))
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["pay_status"] == "refunded"
    listed = {item["id"]: item for item in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "available"


def test_unpaid_item_expires_and_releases(three):
    seller, buyer, _ = three
    item_id = publish(seller, "露营灯")
    order = c.post(f"/api/community/items/{item_id}/request", headers=auth(buyer), json={}).json()
    info = c.get(f"/api/community/items/orders/{order['id']}/payment", headers=auth(buyer)).json()
    with SessionLocal() as db:
        pay = payments.by_no(db, info["payment"]["no"])
        pay.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
    expired = c.get(f"/api/community/items/orders/{order['id']}/payment", headers=auth(buyer))
    assert expired.status_code == 200, expired.text
    assert expired.json()["need_pay"] is False and expired.json()["pay_status"] == "none"
    listed = {item["id"]: item for item in c.get("/api/community/items").json()}
    assert listed[item_id]["status"] == "available"
    bought = c.get("/api/community/items/mine", headers=auth(buyer)).json()["bought"]
    row = next(row for row in bought if row["id"] == order["id"])
    assert row["status"] == "cancelled" and row["pay_status"] == "none"
