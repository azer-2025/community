"""操作日志（D-221，docs/rules/merchant.md「操作日志」）：改数据、发内容记一条，失败的不记；只有店长看，按分组、按人筛。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.shop import ShopProduct
from app.security import create_merchant_token

BARBER = "小林理发"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def owner(merchant: str) -> dict[str, str]:
    with SessionLocal() as db:
        m = db.scalar(select(Merchant.id).where(Merchant.name == merchant))
        u = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m, MerchantUser.role == "owner"))
        return bearer(create_merchant_token(u.id))


def logs(c, who, **params) -> list[dict]:
    r = c.get("/api/merchant/logs", params=params, headers=who)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def test_records_and_filters(c):
    boss = owner(BARBER)
    with SessionLocal() as db:
        store = db.scalar(select(MerchantStore).where(MerchantStore.name == BARBER))
        p = db.scalar(select(ShopProduct).where(ShopProduct.store_id == store.id, ShopProduct.name == "发蜡"))
        sid, pid, price = store.id, p.id, p.price_fen
    r = c.put(f"/api/merchant/shop/products/{pid}", json={"price_fen": price + 100, "active": False}, headers=boss)
    assert r.status_code == 200
    first = logs(c, boss)[0]
    assert first["action_name"] == "改商品" and first["target"] == "发蜡" and first["group"] == "商品与券"
    assert first["detail"] == f"单价 ¥{price / 100:.2f} → ¥{(price + 100) / 100:.2f}，下架" and first["store"] == BARBER
    c.put(f"/api/merchant/shop/products/{pid}", json={"price_fen": price, "active": True}, headers=boss)

    n = len(logs(c, boss))
    c.put(f"/api/merchant/shop/products/{pid}", json={"price_fen": price}, headers=boss)
    assert len(logs(c, boss)) == n, "什么都没改不记"
    assert c.put(f"/api/merchant/shop/products/{pid}", json={"price_fen": -1}, headers=boss).status_code == 400
    assert len(logs(c, boss)) == n, "改失败了不记"

    r = c.put(f"/api/merchant/stores/{sid}", json={"hours": "09:00–20:00", "is_open": False}, headers=boss)
    assert r.status_code == 200
    store_log = logs(c, boss, group="门店与店员")[0]
    assert (
        store_log["action_name"] == "改门店" and "营业时间" in store_log["detail"] and "暂停营业" in store_log["detail"]
    )
    c.put(f"/api/merchant/stores/{sid}", json={"hours": "00:00–23:59", "is_open": True}, headers=boss)
    assert all(x["group"] == "商品与券" for x in logs(c, boss, group="商品与券"))
    assert c.get("/api/merchant/logs", params={"group": "没有"}, headers=boss).status_code == 400

    page = c.get("/api/merchant/logs", headers=boss).json()
    me = page["people"][0]
    assert me["role"] == "店长" and all(x["who"] for x in logs(c, boss, user_id=me["id"]))
    assert all(x["target"] != "发蜡" for x in logs(c, owner("周记卤味"))), "别家的日志看不到"


def test_clerk_cannot_read(c):
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000202"))
        token = bearer(create_merchant_token(u.id))
    assert c.get("/api/merchant/logs", headers=token).status_code == 403


def test_seeded_logs(c):
    """演示数据：照着最近的订单写了接单、完成，还有改商品、改门店。"""
    boss = owner("鲜多多生鲜")
    assert "接单" in {x["action_name"] for x in logs(c, boss, group="订单")}
    assert "改商品" in {x["action_name"] for x in logs(c, boss, group="商品与券")}
    assert "改门店" in {x["action_name"] for x in logs(c, boss, group="门店与店员")}
    times = [x["created_at"] for x in logs(c, boss)]
    assert times == sorted(times, reverse=True), "新的在前"
