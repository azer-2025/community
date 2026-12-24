"""社区优选商品详情：实时订单脱敏、邻居点评按商品筛、详情描述；不影响店铺页原来的匿名评价。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantStore, MerchantUser
from app.models.shop import ShopOrder, ShopProduct, ShopReview
from app.security import create_merchant_token, create_resident_token
from app.serial.shop import mask_resident_name

BREAKFAST = "老街坊早餐铺"
OWNER = "13900000101"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        with SessionLocal() as db:  # 测试不受跑的时间影响：门店全天营业
            for s in db.scalars(select(MerchantStore)):
                s.hours, s.is_open = "00:00–23:59", True
            db.commit()
        yield client_


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def merchant() -> dict[str, str]:
    with SessionLocal() as db:
        return bearer(create_merchant_token(db.scalar(select(MerchantUser).where(MerchantUser.phone == OWNER)).id))


def store_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == BREAKFAST))


def resident_headers() -> tuple[dict[str, str], tuple[str, str, str, str]]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).first()
        return bearer(create_resident_token(r.id, r.house_id)), (
            r.name,
            r.phone,
            r.house.label,
            r.house.building.name,
        )


def test_mask_resident_name():
    assert mask_resident_name("张三") == "张*"
    assert mask_resident_name("金小飞") == "金*飞"
    assert mask_resident_name("欧阳娜娜") == "欧**娜"
    assert mask_resident_name("李") == "李*"
    assert mask_resident_name("") == "邻居"


def test_product_detail_orders_reviews_and_privacy(c):
    sid = store_id()
    headers, (old_name, old_phone, old_house, old_building) = resident_headers()
    with SessionLocal() as db:
        product = db.scalar(select(ShopProduct).where(ShopProduct.store_id == sid, ShopProduct.name == "热干面"))
        assert product, "演示数据里应该有早餐铺的热干面"
        pid = product.id
        old_description = product.description

    oid = None
    review_text = "详情页邻居点评测试"
    description = "热干面是店里的招牌，芝麻酱现调，早上现做现卖。"
    try:
        # 下一单、完成、评价：详情页里要能看到这单和这条评价
        r = c.post(
            f"/api/resident/shops/{sid}/orders",
            json={"items": [{"product_id": pid, "qty": 1}], "mode": "pickup", "note": "详情页测试单"},
            headers=headers,
        )
        assert r.status_code == 201, r.text
        oid = r.json()["id"]
        for action in ("accept", "ready", "done"):
            rr = c.post(f"/api/merchant/shop/orders/{oid}/{action}", json={}, headers=merchant())
            assert rr.status_code == 200, rr.text
        rr = c.post(
            f"/api/resident/shops/orders/{oid}/review",
            json={"stars": 5, "text": review_text},
            headers=headers,
        )
        assert rr.status_code == 201, rr.text
        rr = c.put(f"/api/merchant/shop/products/{pid}", json={"description": description}, headers=merchant())
        assert rr.status_code == 200, rr.text

        detail = c.get(f"/api/resident/shops/products/{pid}", headers=headers)
        assert detail.status_code == 200, detail.text
        data = detail.json()
        assert data["store"]["id"] == sid and data["store"]["name"] == BREAKFAST
        assert data["description"] == description
        assert data["order_count"] >= 1
        assert data["rating"]["count"] >= 1 and data["rating"]["avg"] is not None
        assert any(x["text"] == review_text for x in data["reviews"])
        recent = next(x for x in data["recent_orders"] if x["id"] == oid)
        assert recent["who"] == mask_resident_name(old_name)
        assert recent["place"] == old_building
        assert set(recent) == {"id", "who", "place", "qty", "created_at"}
        assert all("who" not in x for x in data["reviews"])
        # 居民看的实时订单只到「脱敏名字 + 楼栋」，不带手机号、单元门牌和完整姓名
        text = detail.text
        assert old_phone not in text
        assert old_house not in text
        assert old_name not in text
        assert all(x["who"] != old_name and "*" in x["who"] for x in data["recent_orders"])
        # 店铺页原来的评价仍然匿名
        store = c.get(f"/api/resident/shops/{sid}", headers=headers).json()
        assert all("who" not in x for x in store["reviews"])
    finally:
        with SessionLocal() as db:
            if oid:
                for review in db.scalars(select(ShopReview).where(ShopReview.order_id == oid)):
                    db.delete(review)
                order = db.get(ShopOrder, oid)
                if order:
                    db.delete(order)
            product = db.get(ShopProduct, pid)
            if product:
                product.description = old_description
            db.commit()


def test_product_detail_404_for_missing_product(c):
    headers, _ = resident_headers()
    assert c.get("/api/resident/shops/products/99999999", headers=headers).status_code == 404


def test_product_detail_hides_inactive_product(c):
    sid = store_id()
    with SessionLocal() as db:
        product = db.scalar(select(ShopProduct).where(ShopProduct.store_id == sid, ShopProduct.name == "热干面"))
        pid, old = product.id, product.active
        product.active = False
        db.commit()
    try:
        headers, _ = resident_headers()
        assert c.get(f"/api/resident/shops/products/{pid}", headers=headers).status_code == 404

    finally:
        with SessionLocal() as db:
            product = db.get(ShopProduct, pid)
            if product:
                product.active = old
                db.commit()
