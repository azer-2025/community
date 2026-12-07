"""附近商圈（D-118）：找店（分类、排序、搜索）、店铺主页、到店买单（模拟支付）、付过款才能评价、一笔评一次、
30 天内评、评分重算、带图评价、「大家说」总结与缓存。"""

from datetime import timedelta

import pytest
from community_fixtures import fake_storage, jpeg, upload
from fastapi.testclient import TestClient
from ledger_kit import assert_purchase

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.nearby import NearbyOrder, NearbyShop
from app.routers import nearby as router
from app.security import create_resident_token
from app.services import nearby, payments
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def world() -> dict:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="商圈测试楼")
        db.add(building)
        db.flush()
        house = House(building=building, unit="1", room="0301")
        db.add(house)
        db.flush()
        me = Resident(house=house, name="商圈居民", phone="19955550001", activated=True)
        other = Resident(house=house, name="商圈家属", phone="19955550002", activated=True)
        shops = [
            NearbyShop(
                name="测试面馆", category="food", sub="面馆", address="汉阳大道 1 号", distance_m=300, avg_fen=1800
            ),
            NearbyShop(
                name="测试早餐", category="food", sub="早餐", address="汉阳大道 2 号", distance_m=120, avg_fen=900
            ),
            NearbyShop(name="测试洗衣", category="laundry", address="汉阳大道 3 号", distance_m=80, avg_fen=3000),
        ]
        db.add_all([me, other, *shops])
        db.commit()
        out = {"me": me, "other": other, "shops": shops}
        for v in [me, other, *shops]:
            db.refresh(v)
        db.expunge_all()
        return out


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    with TestClient(app) as client_:
        yield client_


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def pay_bill(c, who, shop_id, fen=4200) -> dict:
    body = c.post(f"/api/nearby/shops/{shop_id}/bill", json={"amount_fen": fen}, headers=auth(who)).json()
    assert body["pay"]["amount_fen"] == fen and body["order"]["status"] == "unpaid"
    assert c.post(body["pay"]["prepay"]["mock_pay"], headers=auth(who)).json()["status"] == "paid"
    return c.get(f"/api/nearby/orders/{body['order']['id']}", headers=auth(who)).json()


def test_list_filter_sort_search(c, world):
    me = world["me"]
    food = c.get("/api/nearby/shops", params={"category": "food"}, headers=auth(me)).json()
    names = [s["name"] for s in food]
    assert names.index("测试早餐") < names.index("测试面馆"), "默认离我近"
    assert all(s["category"] == "food" for s in food)
    cheap = c.get("/api/nearby/shops", params={"sort": "cheap", "q": "测试"}, headers=auth(me)).json()
    assert [s["name"] for s in cheap] == ["测试早餐", "测试面馆", "测试洗衣"]
    assert c.get("/api/nearby/shops", params={"sort": "x"}, headers=auth(me)).status_code == 400


def test_review_needs_payment(c, world):
    me, shop = world["me"], world["shops"][0]
    detail = c.get(f"/api/nearby/shops/{shop.id}", headers=auth(me)).json()
    assert detail["can_review_order"] is None and detail["rating"] is None
    assert c.get(f"/api/nearby/shops/{shop.id}/can-review", headers=auth(me)).status_code == 404
    unpaid = c.post(f"/api/nearby/shops/{shop.id}/bill", json={"amount_fen": 100}, headers=auth(me)).json()
    r = c.post(f"/api/nearby/orders/{unpaid['order']['id']}/review", json={"rating": 5, "body": "好"}, headers=auth(me))
    assert (r.status_code, r.json()["detail"]) == (409, "付款后才能评价")


def test_bill_then_review_once(c, world):
    me, other, shop = world["me"], world["other"], world["shops"][0]
    order = pay_bill(c, me, shop.id)
    with SessionLocal() as db:
        pay_no = db.get(NearbyOrder, order["id"]).pay_no
    entry = assert_purchase(c, auth(me), pay_no, biz="nearby", paid_fen=4200)
    assert entry["payment"]["biz_id"] == order["id"]
    assert order["status_name"] == "已支付" and order["review_block"] == ""
    assert c.get(f"/api/nearby/shops/{shop.id}", headers=auth(me)).json()["can_review_order"] == order["id"]
    assert c.get(f"/api/nearby/orders/{order['id']}", headers=auth(other)).status_code == 404, "别人的买单看不到"
    photo = upload(c, "/api/nearby/uploads", auth(me), jpeg(1000, 800))
    review = c.post(
        f"/api/nearby/orders/{order['id']}/review",
        json={"rating": 4, "body": "牛肉面分量足，老板实在", "file_ids": [photo]},
        headers=auth(me),
    ).json()
    assert review["rating"] == 4 and len(review["photos"]) == 1 and review["paid_on"]
    assert "0301" not in str(review) and me.phone not in str(review)
    again = c.post(f"/api/nearby/orders/{order['id']}/review", json={"rating": 5, "body": "再评"}, headers=auth(me))
    assert (again.status_code, again.json()["detail"]) == (409, "这笔已经评价过了")
    detail = c.get(f"/api/nearby/shops/{shop.id}", headers=auth(me)).json()
    assert (detail["rating"], detail["reviews"], detail["photo_reviews"]) == (4.0, 1, 1)
    assert detail["can_review_order"] is None
    pics = c.get(f"/api/nearby/shops/{shop.id}/reviews", params={"photos": True}, headers=auth(me)).json()
    assert [r["id"] for r in pics] == [review["id"]]
    with SessionLocal() as db:
        pay_order = payments.by_no(db, pay_no)
        payments.refund_to(db, pay_order, 200, "退单差额", "system:test")
    assert_purchase(c, auth(me), pay_no, biz="nearby", paid_fen=4200, refunded_fen=200)


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"rating": 6, "body": "好"}, "星级要在 1～5 星"),
        ({"rating": 5, "body": "  "}, "说说这家店怎么样"),
        ({"rating": 5, "body": "全城最好吃"}, "有不能发的词"),
    ],
)
def test_review_rejected(c, world, body, detail):
    order = pay_bill(c, world["me"], world["shops"][1].id, 900)
    r = c.post(f"/api/nearby/orders/{order['id']}/review", json=body, headers=auth(world["me"]))
    assert r.status_code == 400 and detail in r.json()["detail"]


def test_review_window(c, world):
    order = pay_bill(c, world["other"], world["shops"][2].id, 3000)
    with SessionLocal() as db:
        db.get(NearbyOrder, order["id"]).paid_at = utcnow() - timedelta(days=31)
        db.commit()
    r = c.post(
        f"/api/nearby/orders/{order['id']}/review", json={"rating": 3, "body": "还行"}, headers=auth(world["other"])
    )
    assert (r.status_code, r.json()["detail"]) == (409, "付款超过 30 天，不能再评价了")


@pytest.mark.parametrize("fen", [0, 500001])
def test_bill_amount_range(c, world, fen):
    r = c.post(f"/api/nearby/shops/{world['shops'][0].id}/bill", json={"amount_fen": fen}, headers=auth(world["me"]))
    assert r.status_code == 400


def test_summary_needs_three_and_is_cached(c, world, monkeypatch):
    shop = world["shops"][2]
    for who, text in ((world["me"], "洗得干净"), (world["other"], "洗得干净，取件快"), (world["me"], "价格贵一点")):
        order = pay_bill(c, who, shop.id, 3000)
        if text == "价格贵一点":
            calls = []
            assert c.get(f"/api/nearby/shops/{shop.id}/summary", headers=auth(who)).json() == {"items": []}
        c.post(f"/api/nearby/orders/{order['id']}/review", json={"rating": 5, "body": text}, headers=auth(who))

    async def complete(http, messages, tools):
        calls.append(messages[0]["content"])
        return {"content": '```json\n[{"text": "价格贵", "count": 1}, {"text": "洗得干净", "count": 2}]\n```'}

    monkeypatch.setattr(nearby, "complete", complete)
    monkeypatch.setattr(router.config, "DEEPSEEK_API_KEY", "test-key")
    items = c.get(f"/api/nearby/shops/{shop.id}/summary", headers=auth(world["me"])).json()["items"]
    assert items == [{"text": "洗得干净", "count": 2}, {"text": "价格贵", "count": 1}]
    assert "取件快" in calls[0]
    c.get(f"/api/nearby/shops/{shop.id}/summary", headers=auth(world["me"]))
    assert len(calls) == 1, "评价没变，用存着的"
    assert c.get(f"/api/nearby/shops/{shop.id}", headers=auth(world["me"])).json()["summary"] == items


def test_parse_summary_bad_reply():
    assert nearby.parse_summary("不好意思") == []
    assert nearby.parse_summary('[{"text": ""}, {"text": "好吃"}]') == [{"text": "好吃", "count": 1}]
