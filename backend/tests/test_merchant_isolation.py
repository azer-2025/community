"""商户端数据隔离（docs/merchant.md 第 3 节，W6「安全自查 · 商户端」以它为准）：
令牌按类型隔离（员工、居民、商户、儿童互相调都是 401）；别家商户的数据一律 404，不让人试出存在。
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.marketing import MarketingContent
from app.models.merchant import MerchantUser
from app.models.shop import ShopProduct
from app.security import create_merchant_token, create_resident_token


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def merchant_token(phone: str) -> str:
    with SessionLocal() as db:
        return create_merchant_token(db.scalar(select(MerchantUser).where(MerchantUser.phone == phone)).id)


def test_token_kinds_do_not_mix(c):
    staff = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
    with SessionLocal() as db:
        resident = db.scalars(select(Resident).where(Resident.activated)).first()
        resident_token = create_resident_token(resident.id, resident.house_id)
    merchant = merchant_token("13900000101")
    for token in (staff, resident_token):
        assert c.get("/api/merchant/me", headers=bearer(token)).status_code == 401
        assert c.get("/api/merchant/marketing/meta", headers=bearer(token)).status_code == 401
    assert c.get("/api/merchants", headers=bearer(merchant)).status_code == 401  # 商户令牌调后台
    assert c.get("/api/drawing/meta", headers=bearer(merchant)).status_code == 401  # 商户令牌调居民端
    assert c.get("/api/study/kids/me", headers=bearer(merchant)).status_code == 401


def test_other_merchants_content_is_404(c):
    """鲜多多的店长改老街坊的内容：和没有这条一样。"""
    with SessionLocal() as db:
        owner = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000101"))
        content = MarketingContent(
            merchant_id=owner.merchant_id, channel="moments", body="老街坊的稿子", created_by=owner.id
        )
        db.add(content)
        db.commit()
        content_id = content.id
    other = merchant_token("13900000201")
    r = c.put(f"/api/merchant/marketing/contents/{content_id}", json={"text": "改掉"}, headers=bearer(other))
    assert (r.status_code, r.json()["detail"]) == (404, "没有这条内容")
    ids = [x["id"] for x in c.get("/api/merchant/marketing/contents", headers=bearer(other)).json()["items"]]
    assert content_id not in ids


def test_store_and_products_of_other_merchant_are_404(c):
    """生成时选别家的门店、别家的商品，都当没有。"""
    with SessionLocal() as db:
        fresh = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000201")).merchant
        other_store = fresh.stores[0].id
        other_product = db.scalar(select(ShopProduct).where(ShopProduct.store_id == other_store)).id
    token = merchant_token("13900000101")
    body = {"channel": "moments", "promo": "测试"}
    r = c.post("/api/merchant/marketing/generate", json={**body, "store_id": other_store}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (404, "没有这家门店")
    r = c.post("/api/merchant/marketing/generate", json={**body, "product_ids": [other_product]}, headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (404, "有商品不在本店")
