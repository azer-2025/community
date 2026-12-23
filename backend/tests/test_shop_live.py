"""周边好店实时同步：事件总线按门店过滤；商户上架商品后居民端社区商家货架立刻能查到。"""

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantStore, MerchantUser
from app.models.shop import ShopProduct
from app.security import create_merchant_token, create_resident_token
from app.services import shop_live

STORE = "鲜多多生鲜（东门店）"
OWNER = "13900000201"
PRODUCT = "实时上架测试商品"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def resident() -> dict[str, str]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).first()
        return header(create_resident_token(r.id, r.house_id))


def merchant() -> dict[str, str]:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == OWNER))
        return header(create_merchant_token(u.id))


def store_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == STORE))


def test_publish_filters_by_store():
    async def run():
        sub = shop_live.subscribe({1})
        try:
            shop_live.publish("product", 2)
            shop_live.publish("order", 1)
            event = await asyncio.wait_for(sub.queue.get(), timeout=1)
            assert event["kind"] == "order" and event["store_id"] == 1
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(sub.queue.get(), timeout=0.05)
        finally:
            shop_live.unsubscribe(sub)

    asyncio.run(run())


def test_product_catalog_and_live_event(c, monkeypatch):
    sid = store_id()
    calls: list[tuple[str, int]] = []
    monkeypatch.setattr(shop_live, "publish", lambda kind, store: calls.append((kind, store)))
    try:
        r = c.post(
            "/api/merchant/shop/products",
            json={"store_id": sid, "name": PRODUCT, "category": "实时测试", "price_fen": 1234},
            headers=merchant(),
        )
        assert r.status_code == 201, r.text
        assert calls == [("product", sid)]
        items = c.get("/api/resident/shops/products?limit=100", headers=resident()).json()
        hit = next(x for x in items if x["name"] == PRODUCT)
        assert hit["price_fen"] == 1234
        assert hit["store"]["id"] == sid and hit["store"]["name"] == STORE
    finally:
        with SessionLocal() as db:
            p = db.scalar(select(ShopProduct).where(ShopProduct.store_id == sid, ShopProduct.name == PRODUCT))
            if p:
                db.delete(p)
                db.commit()
