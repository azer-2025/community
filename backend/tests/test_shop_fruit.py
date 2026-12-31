"""社区优选水果店：演示数据里的水果店、水果商品能在居民端看到，社区优选下单先付钱，商家才能接单。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantStore, MerchantUser
from app.security import create_merchant_token, create_resident_token

FRUIT = "鲜果时光水果店"
FRUIT_GOODS = {"红富士苹果（斤）", "香蕉（斤）", "脐橙（斤）", "阳光玫瑰葡萄（斤）", "草莓（盒）"}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def resident() -> dict[str, str]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).first()
        return bearer(create_resident_token(r.id, r.house_id))


def fruit_store() -> MerchantStore:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore).where(MerchantStore.name == FRUIT))


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        with SessionLocal() as db:  # 测试不受跑的时间影响；老用例可能把门店改过收银方式
            store = db.scalar(select(MerchantStore).where(MerchantStore.name == FRUIT))
            original = (store.pay_mode, store.hours, store.is_open)
            store.pay_mode, store.hours, store.is_open = "online", "00:00–23:59", True
            db.commit()
        yield client_
        with SessionLocal() as db:
            store = db.scalar(select(MerchantStore).where(MerchantStore.name == FRUIT))
            store.pay_mode, store.hours, store.is_open = original
            db.commit()


def test_fruit_shop_products_visible_in_community_select(c):
    names = [s["name"] for s in c.get("/api/resident/shops", headers=resident()).json()]
    assert FRUIT in names
    store = fruit_store()
    detail = c.get(f"/api/resident/shops/{store.id}", headers=resident()).json()
    assert detail["pay_mode"] == "online"

    catalog = c.get("/api/resident/shops/products", params={"limit": 100}, headers=resident()).json()
    fruits = {p["name"] for p in catalog if p["store"]["name"] == FRUIT}
    assert fruits >= FRUIT_GOODS


def test_fruit_order_pays_before_merchant_accepts(c):
    store = fruit_store()
    catalog = c.get("/api/resident/shops/products", params={"limit": 100}, headers=resident()).json()
    apple = next(p for p in catalog if p["store"]["name"] == FRUIT and p["name"] == "红富士苹果（斤）")
    place = c.post(
        f"/api/resident/shops/{store.id}/orders",
        json={"items": [{"product_id": apple["id"], "qty": 1}], "mode": "pickup", "note": ""},
        headers=resident(),
    )
    assert place.status_code == 201, place.text
    order = place.json()
    assert (order["pay_status"], order["need_pay"]) == ("unpaid", True)
    assert order["pay_no"].startswith("P")

    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000901"))
        owner = bearer(create_merchant_token(user.id))
    blocked = c.post(f"/api/merchant/shop/orders/{order['id']}/accept", json={}, headers=owner)
    assert (blocked.status_code, blocked.json()["detail"]) == (400, "这单还没付款，居民付了再接")

    paid = c.post(f"/api/payments/{order['pay_no']}/mock-pay", headers=resident())
    assert paid.status_code == 200, paid.text
    accepted = c.post(f"/api/merchant/shop/orders/{order['id']}/accept", json={}, headers=owner)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "making"
