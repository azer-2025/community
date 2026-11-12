"""门店与店员、商品管理（D-218）：店长管，店员、别的商户碰不了。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import MerchantStore, MerchantUser
from app.rules.merchant import CLERKS_MAX
from app.security import create_merchant_token

OWNER, CLERK, OTHER = "13900000201", "13900000202", "13900000101"  # 鲜多多店长、东门店店员；早餐铺店长
EAST, SOUTH = "鲜多多生鲜（东门店）", "鲜多多生鲜（南门店）"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def h(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return {"Authorization": f"Bearer {create_merchant_token(u.id)}"}


def sid(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == name))


def test_staff_flow(c):
    data = c.get("/api/merchant/staff", headers=h(OWNER)).json()
    assert data["users"][0]["role"] == "owner" and {s["name"] for s in data["stores"]} == {EAST, SOUTH}
    assert c.get("/api/merchant/staff", headers=h(CLERK)).status_code == 403
    body = {"name": "小周", "phone": "13700001234", "store_id": sid(SOUTH)}
    assert (
        c.post("/api/merchant/staff", json={**body, "store_id": sid("老街坊早餐铺")}, headers=h(OWNER)).status_code
        == 404
    )
    assert c.post("/api/merchant/staff", json={**body, "phone": OTHER}, headers=h(OWNER)).status_code == 409
    r = c.post("/api/merchant/staff", json=body, headers=h(OWNER))
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["role"] == "clerk" and new["store"] == SOUTH and new["active"]
    # 新店员能用手机号登录（开发模式验证码），只看南门店
    code = c.post("/api/merchant/auth/code", json={"phone": body["phone"], "purpose": "login"}).json()["dev_code"]
    token = c.post("/api/merchant/auth/login", json={"phone": body["phone"], "code": code}).json()["token"]
    mine = {"Authorization": f"Bearer {token}"}
    assert {o["store"] for o in c.get("/api/merchant/shop/today", headers=mine).json()["orders"]} <= {SOUTH}
    r = c.put(f"/api/merchant/staff/{new['id']}", json={"name": "周师傅", "store_id": sid(EAST)}, headers=h(OWNER))
    assert r.json()["name"] == "周师傅" and r.json()["store"] == EAST
    # 停用：马上退出登录
    assert c.put(f"/api/merchant/staff/{new['id']}", json={"active": False}, headers=h(OWNER)).json()["active"] is False
    assert c.get("/api/merchant/shop/today", headers=mine).status_code == 401
    assert c.put(f"/api/merchant/staff/{new['id']}", json={"active": True}, headers=h(OWNER)).json()["active"]
    assert c.get("/api/merchant/shop/today", headers=mine).status_code == 200
    owner_id = data["users"][0]["id"]
    assert c.put(f"/api/merchant/staff/{owner_id}", json={"active": False}, headers=h(OWNER)).status_code == 400
    assert c.put(f"/api/merchant/staff/{new['id']}", json={"name": "x"}, headers=h(OTHER)).status_code == 404


def test_clerks_max(c, monkeypatch):
    from app.routers import merchant

    monkeypatch.setattr(merchant, "CLERKS_MAX", 1)
    assert CLERKS_MAX > 1
    body = {"name": "多一个", "phone": "13700009999", "store_id": sid(EAST)}
    assert c.post("/api/merchant/staff", json=body, headers=h(OWNER)).status_code == 409


def test_store_hours_and_pause(c):
    url = f"/api/merchant/stores/{sid(EAST)}"
    assert c.put(url, json={"hours": "早上七点"}, headers=h(OWNER)).status_code == 400
    assert c.put(url, json={"hours": "25:00-21:00"}, headers=h(OWNER)).status_code == 400
    r = c.put(url, json={"hours": "7:00-21:30", "phone": "027-8888"}, headers=h(OWNER)).json()
    assert r["hours"] == "07:00–21:30" and r["phone"] == "027-8888"
    assert c.put(url, json={"is_open": False}, headers=h(OWNER)).json()["is_open"] is False
    assert c.put(url, json={"is_open": True}, headers=h(CLERK)).status_code == 403
    assert c.put(url, json={"is_open": True}, headers=h(OTHER)).status_code == 404
    c.put(url, json={"is_open": True, "hours": "07:00–21:00"}, headers=h(OWNER))


def test_products(c):
    store = sid(EAST)
    items = c.get(f"/api/merchant/shop/products?store_id={store}", headers=h(OWNER)).json()
    assert items and all(x["store_id"] == store for x in items)
    assert c.get(f"/api/merchant/shop/products?store_id={store}", headers=h(CLERK)).status_code == 403
    add = {"store_id": store, "name": "鲜香菇", "category": "蔬菜", "price_fen": 1200}
    assert c.post("/api/merchant/shop/products", json={**add, "price_fen": 0}, headers=h(OWNER)).status_code == 400
    assert c.post("/api/merchant/shop/products", json={**add, "name": " "}, headers=h(OWNER)).status_code == 400
    r = c.post("/api/merchant/shop/products", json=add, headers=h(OWNER))
    assert r.status_code == 201, r.text
    p = r.json()
    assert c.post("/api/merchant/shop/products", json=add, headers=h(OWNER)).status_code == 409
    name = items[0]["name"]
    assert c.put(f"/api/merchant/shop/products/{p['id']}", json={"name": name}, headers=h(OWNER)).status_code == 409
    r = c.put(f"/api/merchant/shop/products/{p['id']}", json={"price_fen": 1350}, headers=h(OWNER)).json()
    assert r["price_fen"] == 1350
    # 居民在周边好店看得到；下架后看不到
    from test_shop_orders import resident

    def on_sale():
        return {x["name"] for x in c.get(f"/api/resident/shops/{store}", headers=resident()).json()["items"]}

    assert "鲜香菇" in on_sale()
    assert (
        c.put(f"/api/merchant/shop/products/{p['id']}", json={"active": False}, headers=h(OWNER)).json()["active"]
        is False
    )
    assert "鲜香菇" not in on_sale()
    assert c.put(f"/api/merchant/shop/products/{p['id']}", json={"price_fen": 1}, headers=h(OTHER)).status_code == 404
