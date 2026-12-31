"""周边好店的钱（D-235，docs/rules/shop.md「线上支付」「手续费与结算设置」「对账」「结算」）：

线上付的单要付过才能接；超时没付自动取消；取消原路退；对账对上 / 对不上；结算按佣金扣完打给商户；
线下付的门店不受影响（老行为不变）；跨商户、跨门店一律 404。"""

from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from ledger_kit import assert_purchase
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantStore, MerchantUser
from app.models.payments import PayOrder
from app.models.shop import ShopOrder, ShopSettlement
from app.security import create_merchant_token, create_resident_token
from app.services import shop_money
from app.timeutil import CN, utcnow

BREAKFAST = "老街坊早餐铺"
SOUTH = "鲜多多生鲜（南门店）"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        with SessionLocal() as db:  # 测试不受跑的时间影响：门店全天营业
            for s in db.scalars(select(MerchantStore)):
                s.hours, s.is_open = "00:00–23:59", True
            db.commit()
        yield client_
        with SessionLocal() as db:  # 别影响别的测试文件
            for s in db.scalars(select(MerchantStore)):
                s.pay_mode, s.commission_bp, s.settle_cycle = "offline", None, "day"
            db.commit()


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


def place(c, sid: int, pid: int, qty: int = 1, who: int = 0):
    body = {"items": [{"product_id": pid, "qty": qty}], "mode": "pickup", "note": ""}
    return c.post(f"/api/resident/shops/{sid}/orders", json=body, headers=resident(who))


def set_online(sid: int, bp: int | None = None) -> None:
    """把一家门店改成线上付（可选设佣金），测试完由fixture恢复。"""
    with SessionLocal() as db:
        s = db.get(MerchantStore, sid)
        s.pay_mode, s.commission_bp = "online", bp
        db.commit()


def mock_pay(c, pay_no: str, who: int = 0):
    return c.post(f"/api/payments/{pay_no}/mock-pay", headers=resident(who))


def test_seeded_offline_store_keeps_old_behavior(c):
    """老演示门店显式保留线下付：下单不建支付单，商户直接能接（老行为不变）。"""
    sid = store_id(BREAKFAST)
    # 店铺页要告诉居民「下单就付还是取货时付」：确认框按 pay_mode 换说法
    assert c.get(f"/api/resident/shops/{sid}", headers=resident()).json()["pay_mode"] == "offline"
    o = place(c, sid, goods(c, sid)["热干面"]).json()
    assert (o["pay_status"], o["pay_status_name"], o["need_pay"]) == ("none", "线下付", False)
    assert o["pay_no"] == ""
    clerk = merchant("13900000102")
    assert c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=clerk).json()["status"] == "making"


def test_online_order_must_pay_before_accept(c):
    """线上付的单：下单就有一张待付支付单，没付商户接不了，付了才能接。"""
    sid = store_id(BREAKFAST)
    set_online(sid)
    try:
        assert c.get(f"/api/resident/shops/{sid}", headers=resident()).json()["pay_mode"] == "online"
        g = goods(c, sid)
        r = place(c, sid, g["热干面"], 2)
        assert r.status_code == 201, r.text
        o = r.json()
        assert (o["status"], o["pay_status"], o["need_pay"]) == ("new", "unpaid", True)
        assert o["pay_no"].startswith("P")
        with SessionLocal() as db:
            pay = db.scalar(select(PayOrder).where(PayOrder.no == o["pay_no"]))
            assert (pay.biz, pay.biz_id, pay.amount_fen) == ("shop", o["id"], 2 * 700)

        clerk = merchant("13900000102")
        r = c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=clerk)
        assert (r.status_code, r.json()["detail"]) == (400, "这单还没付款，居民付了再接")

        pay_info = c.get(f"/api/resident/shops/orders/{o['id']}/payment", headers=resident()).json()
        assert pay_info["amount_fen"] == 2 * 700 and pay_info["prepay"]["channel"] == "mock"

        assert mock_pay(c, o["pay_no"]).status_code == 200
        mine = c.get(f"/api/resident/shops/orders/{o['id']}", headers=resident()).json()
        assert (mine["pay_status"], mine["pay_status_name"], mine["need_pay"]) == ("paid", "已收款", False)
        assert mine["paid_at"]

        assert (
            c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=clerk).json()["status"] == "making"
        )
    finally:
        with SessionLocal() as db:
            db.get(MerchantStore, sid).pay_mode = "offline"
            db.commit()


def test_unpaid_expires_and_cancels_order(c):
    """线上付的没在期限内付，支付单一关，订单自动取消。"""
    sid = store_id(BREAKFAST)
    set_online(sid)
    try:
        o = place(c, sid, goods(c, sid)["蛋酒"]).json()
        with SessionLocal() as db:  # 把期限拨到过去
            pay = db.scalar(select(PayOrder).where(PayOrder.no == o["pay_no"]))
            pay.expires_at = utcnow() - timedelta(seconds=1)
            db.commit()
        mine = c.get(f"/api/resident/shops/orders/{o['id']}", headers=resident()).json()
        assert (mine["status"], mine["pay_status"]) == ("cancelled", "none")
        assert "没付" in mine["cancel_reason"]
        with SessionLocal() as db:
            pay = db.scalar(select(PayOrder).where(PayOrder.no == o["pay_no"]))
            assert pay.status == "closed"
    finally:
        with SessionLocal() as db:
            db.get(MerchantStore, sid).pay_mode = "offline"
            db.commit()


def test_cancel_refunds_paid_order(c):
    """线上付过钱，商户取消 / 居民在接单前取消，都原路全额退。"""
    sid = store_id(BREAKFAST)
    set_online(sid)
    try:
        g = goods(c, sid)
        # 居民自己取消（接单前）
        o = place(c, sid, g["热干面"]).json()
        mock_pay(c, o["pay_no"])
        r = c.post(f"/api/resident/shops/orders/{o['id']}/cancel", headers=resident())
        assert r.json()["pay_status"] == "refunded"
        assert r.json()["refunded_fen"] == 700
        assert_purchase(c, resident(), o["pay_no"], biz="shop", paid_fen=700, refunded_fen=700)
        with SessionLocal() as db:
            pay = db.scalar(select(PayOrder).where(PayOrder.no == o["pay_no"]))
            assert (pay.status, pay.refunded_fen) == ("refunded", 700)

        # 商户取消
        o = place(c, sid, g["蛋酒"]).json()
        mock_pay(c, o["pay_no"])
        clerk = merchant("13900000102")
        c.post(f"/api/merchant/shop/orders/{o['id']}/accept", json={}, headers=clerk)
        r = c.post(f"/api/merchant/shop/orders/{o['id']}/cancel", json={"reason": "卖完了"}, headers=clerk)
        assert (r.json()["pay_status"], r.json()["refunded_fen"]) == ("refunded", 500)
    finally:
        with SessionLocal() as db:
            db.get(MerchantStore, sid).pay_mode = "offline"
            db.commit()


def test_recon_matches(c):
    """对账：平台账和渠道流水对得上就是「已对平」；渠道少记一笔就标「有差异」。"""
    sid = store_id(BREAKFAST)
    set_online(sid)
    try:
        o = place(c, sid, goods(c, sid)["热干面"]).json()
        mock_pay(c, o["pay_no"])
        owner = merchant("13900000101")
        rows = c.get(f"/api/merchant/shop/money/recon?store_id={sid}", headers=owner).json()["items"]
        row = next(r for r in rows if r["orders"] >= 1)
        assert row["status"] == "ok" and row["gap_fen"] == 0
        assert row["orders_fen"] == row["channel_fen"]

        with SessionLocal() as db:  # 抹掉一笔渠道流水，造成差异
            from app.models.payments import PayTxn

            txn = db.scalar(
                select(PayTxn).where(
                    PayTxn.order_id == db.scalar(select(PayOrder.id).where(PayOrder.no == o["pay_no"]))
                )
            )
            db.delete(txn)
            db.commit()
        rows = c.get(f"/api/merchant/shop/money/recon?store_id={sid}", headers=owner).json()["items"]
        row = next(r for r in rows if r["orders"] >= 1)
        assert row["status"] == "diff" and row["gap_fen"] > 0
        assert "差" in row["note"]
        r = c.post(f"/api/merchant/shop/money/recon/{row['id']}/check", json={"note": ""}, headers=owner)
        assert r.status_code == 400  # 有差异必须写一句
        r = c.post(f"/api/merchant/shop/money/recon/{row['id']}/check", json={"note": "渠道补推了"}, headers=owner)
        assert r.json()["check_note"] == "渠道补推了"
    finally:
        with SessionLocal() as db:
            db.get(MerchantStore, sid).pay_mode = "offline"
            db.commit()


def test_settlement_flow(c):
    """结算：按佣金扣完打给商户；商户确认后才能打款；打款后不能再作废。"""
    sid = store_id(BREAKFAST)
    set_online(sid, bp=500)  # 5% 佣金，好算
    try:
        o = place(c, sid, goods(c, sid)["热干面"], 2).json()
        mock_pay(c, o["pay_no"])
        clerk = merchant("13900000102")
        for act in ("accept", "ready", "done"):
            c.post(f"/api/merchant/shop/orders/{o['id']}/{act}", json={}, headers=clerk)

        # 完成后压 1 天再结：把完成时间拨到昨天
        with SessionLocal() as db:
            row = db.get(ShopOrder, o["id"])
            row.done_at = datetime(2026, 1, 1, tzinfo=CN)  # 远在过去
            db.commit()

        owner = merchant("13900000101")
        r = c.post(f"/api/merchant/shop/money/settlements/refresh?store_id={sid}", headers=owner)
        assert r.status_code == 200, r.text
        made = r.json()["items"]
        s = next(x for x in made if x["orders"] >= 1)
        gross = 2 * 700
        assert s["gross_fen"] == gross
        assert s["commission_fen"] == round(gross * 0.05)
        assert s["net_fen"] == gross - s["commission_fen"]

        detail = c.get(f"/api/merchant/shop/money/settlements/{s['id']}", headers=owner).json()
        assert any(x["id"] == o["id"] for x in detail["items"])

        r = c.post(f"/api/merchant/shop/money/settlements/{s['id']}/confirm", json={"note": "核对无误"}, headers=owner)
        assert (r.json()["status"], r.json()["status_name"]) == ("confirmed", "已确认")

        with SessionLocal() as db:  # 运营端打款
            row = db.get(ShopSettlement, s["id"])
            shop_money.pay(db, row, "BANK123")
        with SessionLocal() as db:
            row = db.get(ShopSettlement, s["id"])
            assert (row.status, row.pay_ref) == ("paid", "BANK123")

        # 打款后不能作废
        with SessionLocal() as db:
            row = db.get(ShopSettlement, s["id"])
            with pytest.raises(HTTPException) as e:
                shop_money.void(db, row, "算错了")
            assert e.value.status_code == 400
    finally:
        with SessionLocal() as db:
            s = db.get(MerchantStore, sid)
            s.pay_mode, s.commission_bp = "offline", None
            db.commit()


def test_money_isolation(c):
    """跨商户看别人的门店钱：一律 404。"""
    other = merchant("13900000201")  # 鲜多多的店长
    sid = store_id(BREAKFAST)
    assert c.get(f"/api/merchant/shop/money/recon?store_id={sid}", headers=other).status_code == 404
    assert (
        c.put(f"/api/merchant/shop/money/stores/{sid}", json={"pay_mode": "online"}, headers=other).status_code == 404
    )


def test_clerk_cannot_change_settings(c):
    """店员只能看钱，不能改收银方式、佣金、结算周期。"""
    sid = store_id(BREAKFAST)
    clerk = merchant("13900000102")
    assert c.get("/api/merchant/shop/money", headers=clerk).status_code == 200
    assert (
        c.put(f"/api/merchant/shop/money/stores/{sid}", json={"pay_mode": "online"}, headers=clerk).status_code == 403
    )


def test_wallet_summary(c):
    """钱袋子：线上收了多少、退了多少、待结多少、有没有没对上的日子。"""
    sid = store_id(BREAKFAST)
    set_online(sid)
    try:
        o = place(c, sid, goods(c, sid)["热干面"]).json()
        mock_pay(c, o["pay_no"])
        owner = merchant("13900000101")
        w = c.get("/api/merchant/shop/money", headers=owner).json()
        assert w["paid_fen"] >= 700 and w["orders"] >= 1
        assert w["online"] is True
        store = next(s for s in w["stores"] if s["id"] == sid)
        assert store["pay_mode"] == "online" and store["commission_bp"] == 300
    finally:
        with SessionLocal() as db:
            db.get(MerchantStore, sid).pay_mode = "offline"
            db.commit()


def test_period_of():
    """结算周期：按天就是当天；按周是周一到周日；按月是自然月。"""
    d = datetime(2026, 11, 26, tzinfo=CN).date()  # 周四
    assert shop_money.period_of("day", d) == ("2026-11-26", d, d)
    tag, start, end = shop_money.period_of("week", d)
    assert (tag, start, end) == (
        "2026-W48",
        datetime(2026, 11, 23, tzinfo=CN).date(),
        datetime(2026, 11, 29, tzinfo=CN).date(),
    )
    tag, start, end = shop_money.period_of("month", d)
    assert (tag, start, end) == (
        "2026-11",
        datetime(2026, 11, 1, tzinfo=CN).date(),
        datetime(2026, 11, 30, tzinfo=CN).date(),
    )


def test_commission_bounds():
    """佣金不能超过 20%；没设用默认 3%。"""
    s = MerchantStore(name="x", address="", commission_bp=None)
    assert shop_money.commission_bp(s) == 300
    shop_money.set_commission(s, 1000)
    assert shop_money.commission_bp(s) == 1000
    with pytest.raises(HTTPException) as e:
        shop_money.set_commission(s, 2001)
    assert e.value.status_code == 400
    assert shop_money.commission_of(s, 1000) == 100


def test_new_store_defaults_online(c):
    """新门店不显式设置收银方式时默认线上付；老门店的线下设置不迁移。"""
    with SessionLocal() as db:
        source = db.scalar(select(MerchantStore).where(MerchantStore.name == BREAKFAST))
        store = MerchantStore(
            merchant_id=source.merchant_id,
            name="默认线上测试门店",
            address="测试地址",
            hours="00:00–23:59",
        )
        db.add(store)
        db.commit()
        store_id_ = store.id
    try:
        with SessionLocal() as db:
            assert db.get(MerchantStore, store_id_).pay_mode == "online"
    finally:
        with SessionLocal() as db:
            store = db.get(MerchantStore, store_id_)
            if store:
                db.delete(store)
                db.commit()
