"""周边好店订单（D-215，docs/rules/shop.md「订单状态」「商户操作」「下单」）：居民下单 → 商户接单、备好、完成；取消；
营业时间；商户端今天的汇总；数据隔离（别家商户、别的门店、别的居民的单一律 404）。"""

from collections import Counter
from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantStore, MerchantUser
from app.models.shop import ShopProduct
from app.security import create_merchant_token, create_resident_token
from app.services.shop import open_now
from app.timeutil import CN

BREAKFAST = "老街坊早餐铺"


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


def merchant(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        return bearer(create_merchant_token(db.scalar(select(MerchantUser).where(MerchantUser.phone == phone)).id))


def resident(i: int = 0) -> dict[str, str]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[i]
        return bearer(create_resident_token(r.id, r.house_id))


def store_id(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == name))


def goods(c, sid: int) -> dict[str, int]:
    return {p["name"]: p["id"] for p in c.get(f"/api/resident/shops/{sid}", headers=resident()).json()["items"]}


def place(c, sid: int, lines: list[tuple[int, int]], mode: str = "pickup", who: int = 0, note: str = ""):
    body = {"items": [{"product_id": p, "qty": n} for p, n in lines], "mode": mode, "note": note}
    return c.post(f"/api/resident/shops/{sid}/orders", json=body, headers=resident(who))


def test_list_only_approved_stores(c):
    names = [s["name"] for s in c.get("/api/resident/shops", headers=resident()).json()]
    assert BREAKFAST in names and "鲜多多生鲜（南门店）" in names
    assert "甜心烘焙" not in names and "阿芳水果" not in names  # 待审核、已驳回的不给居民看
    with SessionLocal() as db:
        pending = db.scalar(select(MerchantStore.id).where(MerchantStore.name == "甜心烘焙"))
    assert c.get(f"/api/resident/shops/{pending}", headers=resident()).status_code == 404


def test_order_flow(c):
    sid = store_id(BREAKFAST)
    g = goods(c, sid)
    r = place(c, sid, [(g["热干面"], 2), (g["蛋酒"], 1), (g["热干面"], 1)], mode="delivery", note="少放辣")
    assert r.status_code == 201, r.text
    o = r.json()
    assert (o["status"], o["total_fen"], o["can_cancel"]) == ("new", 3 * 700 + 500, True)
    assert [(x["name"], x["qty"]) for x in o["items"]] == [("热干面", 3), ("蛋酒", 1)]

    owner, clerk = merchant("13900000101"), merchant("13900000102")
    board = c.get("/api/merchant/shop/today", headers=clerk).json()
    mine = next(x for x in board["orders"] if x["id"] == o["id"])
    assert mine["no"] == o["no"] and mine["note"] == "少放辣"
    assert "单元" in mine["who"] and "尾号" in mine["who"]  # 送货上门：楼栋单元门牌 + 尾号，没有名字

    assert (
        c.post(f"/api/merchant/shop/orders/{o['id']}/done", json={}, headers=clerk).status_code == 400
    )  # 没接单不能完成
    for act, status in (("accept", "making"), ("ready", "ready"), ("done", "done")):
        r = c.post(f"/api/merchant/shop/orders/{o['id']}/{act}", json={}, headers=owner if act == "done" else clerk)
        assert r.json()["status"] == status, r.text
    mine = c.get(f"/api/resident/shops/orders/{o['id']}", headers=resident()).json()
    assert mine["status_name"] == "已完成" and mine["accepted_at"] and mine["done_at"]

    board = c.get("/api/merchant/shop/today", headers=owner).json()
    stats = board["stats"]
    assert stats["orders"] >= 1 and stats["revenue_fen"] >= 2600 and stats["accept_minutes"] is not None
    # 今天卖得最好的按今天的单（演示数据灌到现在为止，几点跑单数不一样）数出来：刚下的 3 碗热干面算进去了
    sold = Counter()
    for x in board["orders"]:
        if x["status"] != "cancelled":
            for line in x["items"]:
                sold[line["name"]] += line["qty"]
    top = {t["name"]: t["qty"] for t in stats["top"]}
    assert all(sold[n] == q for n, q in top.items()) and sold["热干面"] >= 3
    assert "热干面" in top or sold["热干面"] <= min(top.values())


def test_cancel_rules(c):
    sid = store_id(BREAKFAST)
    g = goods(c, sid)
    o = place(c, sid, [(g["豆皮"], 1)]).json()
    assert c.post(f"/api/resident/shops/orders/{o['id']}/cancel", headers=resident()).json()["status"] == "cancelled"

    o = place(c, sid, [(g["豆皮"], 1)]).json()
    clerk = merchant("13900000102")
    c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=clerk)
    r = c.post(f"/api/resident/shops/orders/{o['id']}/cancel", headers=resident())
    assert (r.status_code, r.json()["detail"]) == (400, "商户已经接单了，要取消请联系商户")
    r = c.post(f"/api/merchant/shop/orders/{o['id']}/cancel", json={"reason": " "}, headers=clerk)
    assert r.status_code == 400  # 取消要写原因
    r = c.post(f"/api/merchant/shop/orders/{o['id']}/cancel", json={"reason": "豆皮卖完了"}, headers=clerk)
    assert r.json()["status"] == "cancelled"
    mine = c.get(f"/api/resident/shops/orders/{o['id']}", headers=resident()).json()
    assert (mine["cancel_reason"], mine["cancelled_by"]) == ("豆皮卖完了", "merchant")


def test_bad_orders(c):
    sid = store_id(BREAKFAST)
    g = goods(c, sid)
    assert place(c, sid, []).status_code == 400
    assert place(c, sid, [(g["热干面"], 100)]).status_code == 400
    assert place(c, sid, [(g["热干面"], 1)], mode="fly").status_code == 400
    assert place(c, sid, [(g["热干面"], 1)], note="多" * 61).status_code == 400
    other = goods(c, store_id("小林理发"))["男士剪发"]
    assert place(c, sid, [(other, 1)]).status_code == 400  # 别家店的商品
    with SessionLocal() as db:
        db.get(ShopProduct, g["面窝"]).active = False
        db.commit()
    r = place(c, sid, [(g["面窝"], 1)])
    assert (r.status_code, r.json()["detail"]) == (400, "「面窝」已经下架了，请刷新后重新选")
    assert "面窝" not in goods(c, sid)


def test_paused_store(c):
    sid = store_id("鲜多多生鲜（南门店）")
    g = goods(c, sid)
    with SessionLocal() as db:
        db.get(MerchantStore, sid).is_open = False
        db.commit()
    r = place(c, sid, [(next(iter(g.values())), 1)])
    assert (r.status_code, r.json()["detail"]) == (400, "这家店暂停营业了，过会儿再来看看")
    with SessionLocal() as db:
        db.get(MerchantStore, sid).is_open = True
        db.commit()


def test_open_now():
    s = MerchantStore(name="x", address="", hours="06:00–13:00", is_open=True)
    at = lambda h, m=0: datetime(2026, 11, 11, h, m, tzinfo=CN)  # noqa: E731
    assert open_now(s, at(6)) and open_now(s, at(12, 59))
    assert not open_now(s, at(5, 59)) and not open_now(s, at(13))
    s.hours = "18:00-02:00"  # 跨夜
    assert open_now(s, at(23)) and open_now(s, at(1)) and not open_now(s, at(12))
    s.hours = "全天"  # 认不出来只看是否暂停营业
    assert open_now(s, at(3))
    s.is_open = False
    assert not open_now(s, at(3))


def test_isolation(c):
    sid = store_id(BREAKFAST)
    o = place(c, sid, [(goods(c, sid)["热干面"], 1)]).json()
    other = merchant("13900000201")  # 鲜多多的店长
    assert c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=other).status_code == 404
    assert all(x["id"] != o["id"] for x in c.get("/api/merchant/shop/today", headers=other).json()["orders"])
    assert c.get(f"/api/resident/shops/orders/{o['id']}", headers=resident(1)).status_code == 404
    assert c.post(f"/api/resident/shops/orders/{o['id']}/cancel", headers=resident(1)).status_code == 404
    assert c.get("/api/merchant/shop/today", headers=resident()).status_code == 401
    assert c.get("/api/resident/shops", headers=merchant("13900000101")).status_code == 401


def test_clerk_sees_only_own_store(c):
    """鲜多多店员（东门店）看不到南门店的单。"""
    south = store_id("鲜多多生鲜（南门店）")
    o = place(c, south, [(next(iter(goods(c, south).values())), 1)]).json()
    with SessionLocal() as db:
        clerk = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000202"))
        clerk_store = clerk.store_id
    if clerk_store == south:
        pytest.skip("演示数据里店员在南门店")
    headers = merchant("13900000202")
    assert all(x["id"] != o["id"] for x in c.get("/api/merchant/shop/today", headers=headers).json()["orders"])
    assert c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=headers).status_code == 404
    owner = c.get("/api/merchant/shop/today", headers=merchant("13900000201")).json()
    assert any(x["id"] == o["id"] for x in owner["orders"])
