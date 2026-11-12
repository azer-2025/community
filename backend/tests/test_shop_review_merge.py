"""店铺评价合并（D-224）：入驻门店到店买单的评价（nearby_review）在商户端「点评」和 AI 店长里一起看、能回复；
两个店铺页的评分、评价数合起来算，显示同一个分数；两个店铺页互相能跳。"""

import pytest
from community_fixtures import fake_storage
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantLog, MerchantStore, MerchantUser
from app.models.nearby import NearbyShop
from app.security import create_merchant_token, create_resident_token
from app.services import shop_agent

BREAKFAST = "老街坊早餐铺"  # 入驻了：附近有它的店铺页
OWNER, OTHER_OWNER, OTHER_CLERK = "13900000101", "13900000201", "13900000202"  # 早餐铺店长；鲜多多店长、店员


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    with TestClient(app) as client_:
        yield client_


def merchant(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return {"Authorization": f"Bearer {create_merchant_token(u.id)}"}


def linked() -> tuple[int, int]:
    """早餐铺的门店编号、附近店铺页编号。"""
    with SessionLocal() as db:
        store = db.scalar(select(MerchantStore).where(MerchantStore.name == BREAKFAST))
        shop = db.scalar(select(NearbyShop).where(NearbyShop.store_id == store.id))
        return store.id, shop.id


def resident(n: int) -> dict[str, str]:
    """第 n 位已登录过居民端的居民。"""
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[n]
        return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def bill_review(c, h: dict[str, str], shop_id: int, rating: int, body: str) -> int:
    """到店买单付款、写评价，返回评价编号。"""
    bill = c.post(f"/api/nearby/shops/{shop_id}/bill", json={"amount_fen": 1800}, headers=h).json()
    assert "pay" in bill, bill
    assert c.post(bill["pay"]["prepay"]["mock_pay"], headers=h).json()["status"] == "paid"
    r = c.post(f"/api/nearby/orders/{bill['order']['id']}/review", json={"rating": rating, "body": body}, headers=h)
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_same_rating_on_both_pages(c):
    store_id, shop_id = linked()
    h = resident(3)
    bill_review(c, h, shop_id, 2, "豆浆有点淡")
    near = c.get(f"/api/nearby/shops/{shop_id}", headers=h).json()
    shops = c.get(f"/api/resident/shops/{store_id}", headers=h).json()
    assert near["reviews"] == shops["rating"]["count"] and near["rating"] == shops["rating"]["avg"]
    assert near["online_reviews"] >= 1, "演示数据里早餐铺有线上下单的评价"
    # 互相跳：附近的店铺页带门店编号，周边好店的店铺页带附近的店铺页编号
    assert near["store_id"] == store_id and shops["nearby_shop_id"] == shop_id
    sources = {x["source"] for x in shops["reviews"]}
    assert "nearby" in sources and any(x["text"] == "豆浆有点淡" and x["items"] == [] for x in shops["reviews"])


def test_merchant_sees_and_replies(c):
    store_id, shop_id = linked()
    h = resident(4)
    rid = bill_review(c, h, shop_id, 1, "油条凉了")
    data = c.get("/api/merchant/shop/reviews?unreplied=true&stars_max=3", headers=merchant(OWNER)).json()
    mine = next(x for x in data["items"] if x["source"] == "nearby" and x["id"] == rid)
    assert mine["source_name"] == "到店买单" and mine["low"] and mine["store_id"] == store_id
    assert mine["order_no"] == "买单 18 元" and "的居民" in mine["who"]
    assert data["summary"]["low_unreplied"] >= 1
    assert {x["source"] for x in data["items"]} == {"shop", "nearby"}
    stamps = [x["created_at"] for x in data["items"]]
    assert stamps == sorted(stamps, reverse=True), "两处混在一起按时间排，新的在前"

    url = f"/api/merchant/shop/reviews/nearby/{rid}/reply"
    assert c.post(url, json={"text": "抱歉"}, headers=merchant(OTHER_OWNER)).status_code == 404
    assert c.post(url, json={"text": "抱歉"}, headers=merchant(OTHER_CLERK)).status_code == 403
    assert (
        c.post("/api/merchant/shop/reviews/x/1/reply", json={"text": "抱歉"}, headers=merchant(OWNER)).status_code
        == 400
    )
    r = c.post(url, json={"text": "实在抱歉，以后油条现炸现给。"}, headers=merchant(OWNER)).json()
    assert r["reply"] == "实在抱歉，以后油条现炸现给。" and r["source"] == "nearby"
    seen = c.get(f"/api/nearby/shops/{shop_id}/reviews", headers=h).json()
    assert next(x for x in seen if x["id"] == rid)["reply"] == "实在抱歉，以后油条现炸现给。"
    with SessionLocal() as db:
        log = db.scalars(
            select(MerchantLog).where(MerchantLog.action == "review_reply").order_by(MerchantLog.id.desc())
        )
        assert "到店买单" in log.first().target


def test_ai_draft_for_nearby_review(c):
    _, shop_id = linked()
    rid = bill_review(c, resident(5), shop_id, 3, "排队有点久")
    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    with SessionLocal() as db:
        owner = db.scalar(select(MerchantUser).where(MerchantUser.phone == OWNER))
        got = c.get(f"/api/internal/shop/reviews?merchant_user_id={owner.id}", headers=svc).json()
        assert any(x["source"] == "nearby" and x["id"] == rid for x in got["items"])
        url = f"/api/internal/shop/reviews/nearby/{rid}/draft"
        r = c.post(url, json={"merchant_user_id": owner.id, "text": "谢谢提醒，早高峰加一个人。"}, headers=svc).json()
        assert r["kind"] == "nearby_review_reply" and r["review"]["draft"] == "谢谢提醒，早高峰加一个人。"
        assert r["review"]["reply"] == ""
        card = shop_agent.card(db, owner, "nearby_review_reply", rid)
        assert card and card["review"]["source"] == "nearby"
        other = db.scalar(select(MerchantUser).where(MerchantUser.phone == OTHER_OWNER))
        assert shop_agent.card(db, other, "nearby_review_reply", rid) is None, "别的商户看不到"


def test_seed_counts_both():
    """演示数据灌完，入驻门店附近店铺页的评价数 = 到店买单的 + 线上下单的；有商家回复过的。"""
    from sqlalchemy import func

    from app.models.nearby import NearbyReview
    from app.models.shop import ShopReview

    with SessionLocal() as db:
        shops = db.scalars(select(NearbyShop).where(NearbyShop.store_id.is_not(None))).all()
        assert shops
        for x in shops:
            own = db.scalar(select(func.count()).select_from(NearbyReview).where(NearbyReview.shop_id == x.id))
            online = db.scalar(select(func.count()).select_from(ShopReview).where(ShopReview.store_id == x.store_id))
            assert x.review_count == own + online, x.name
        assert db.scalar(select(func.count()).select_from(NearbyReview).where(NearbyReview.reply != ""))
