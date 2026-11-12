"""周边好店优惠券（D-219，docs/rules/shop.md「优惠券」）：店长发券、停发，居民领券，下单自动用省钱最多的一张，
取消退回；营业额按实收算；店员只能看；运营端经内部接口看全部商户的券。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.rules.shop import COUPON_ACTIVE_MAX, COUPON_DAYS_MAX, COUPON_PER_RESIDENT, PAY_MIN_FEN
from app.security import create_merchant_token, create_resident_token
from app.timeutil import cn_today

BREAKFAST, ZHOU = "老街坊早餐铺", "周记卤味"
FRESH_EAST, FRESH_SOUTH = "鲜多多生鲜（东门店）", "鲜多多生鲜（南门店）"
# 用排在后面的居民：演示数据里的领券都用掉了，这几位在这里领的券别的测试文件不会碰到
R1, R2, R3 = -1, -2, -3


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


def owner(merchant: str) -> dict[str, str]:
    with SessionLocal() as db:
        m = db.scalar(select(Merchant.id).where(Merchant.name == merchant))
        u = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m, MerchantUser.role == "owner"))
        return bearer(create_merchant_token(u.id))


def clerk(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        return bearer(create_merchant_token(db.scalar(select(MerchantUser.id).where(MerchantUser.phone == phone))))


def resident(i: int) -> dict[str, str]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[i]
        return bearer(create_resident_token(r.id, r.house_id))


def sid(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == name))


def coupon(store_id: int | None, threshold: int, cut: int, total: int = 10, start: int = 0, end: int = 6) -> dict:
    today = cn_today()
    return {
        "store_id": store_id,
        "threshold_fen": threshold,
        "cut_fen": cut,
        "total": total,
        "start_on": str(today + timedelta(days=start)),
        "end_on": str(today + timedelta(days=end)),
    }


def goods(c, store: int, who: int) -> dict[str, int]:
    return {p["name"]: p["id"] for p in c.get(f"/api/resident/shops/{store}", headers=resident(who)).json()["items"]}


PLACED: list[tuple[int, int]] = []  # (居民, 订单)：测完取消，不留给别的测试


def place(c, store: int, lines: list[tuple[int, int]], who: int):
    body = {"items": [{"product_id": p, "qty": n} for p, n in lines], "mode": "pickup"}
    r = c.post(f"/api/resident/shops/{store}/orders", json=body, headers=resident(who))
    assert r.status_code == 201, r.text
    PLACED.append((who, r.json()["id"]))
    return r.json()


@pytest.fixture(autouse=True)
def _cancel_placed(c):
    yield
    while PLACED:
        who, oid = PLACED.pop()
        c.post(f"/api/resident/shops/orders/{oid}/cancel", headers=resident(who))  # 已经取消了的返回 400，不要紧


def shown(c, store: int, who: int, coupon_id: int) -> dict:
    page = c.get(f"/api/resident/shops/{store}", headers=resident(who)).json()
    return next(x for x in page["coupons"] if x["id"] == coupon_id)


def test_create_checks(c):
    me = owner(BREAKFAST)
    store = sid(BREAKFAST)
    bad = [
        (coupon(store, 1000, 1000), 400, "比门槛少"),
        (coupon(store, 0, 10001), 400, "减多少"),
        (coupon(store, -1, 100), 400, "负数"),
        (coupon(store, 1000, 100, total=0), 400, "发 1～"),
        (coupon(store, 1000, 100, start=3, end=2), 400, "早于"),
        (coupon(store, 1000, 100, start=-5, end=-1), 400, "已经过了"),
        (coupon(store, 1000, 100, end=COUPON_DAYS_MAX), 400, f"最多 {COUPON_DAYS_MAX} 天"),
        (coupon(sid(FRESH_EAST), 1000, 100), 404, "门店"),  # 别家的门店
    ]
    for body, code, words in bad:
        r = c.post("/api/merchant/shop/coupons", json=body, headers=me)
        assert r.status_code == code and words in r.json()["detail"], (body, r.text)
    r = c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 100, end=COUPON_DAYS_MAX - 1), headers=me)
    assert r.status_code == 201, r.text
    got = r.json()
    assert (got["rule"], got["store"], got["state_name"], got["claimed"], got["used"]) == (
        "无门槛减 1",
        "全部门店",
        "发放中",
        0,
        0,
    )
    # 别的商户停不了；停发后状态是已停发，再停 400
    assert c.post(f"/api/merchant/shop/coupons/{got['id']}/stop", headers=owner(ZHOU)).status_code == 404
    assert c.post(f"/api/merchant/shop/coupons/{got['id']}/stop", headers=me).json()["state_name"] == "已停发"
    assert c.post(f"/api/merchant/shop/coupons/{got['id']}/stop", headers=me).status_code == 400


def test_clerk_only_reads(c):
    east_clerk = clerk("13900000202")  # 鲜多多东门店的店员
    assert c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 100), headers=east_clerk).status_code == 403
    data = c.get("/api/merchant/shop/coupons", headers=east_clerk).json()
    assert data["items"] and {x["store"] for x in data["items"]} <= {"全部门店", FRESH_EAST}  # 看不到南门店的
    assert data["limits"]["active_max"] == COUPON_ACTIVE_MAX
    all_stores = c.get("/api/merchant/shop/coupons", headers=owner("鲜多多生鲜")).json()["items"]
    assert FRESH_SOUTH in {x["store"] for x in all_stores}


def test_claim_use_cancel(c):
    me, store = owner(BREAKFAST), sid(BREAKFAST)
    cid = c.post("/api/merchant/shop/coupons", json=coupon(store, 1000, 300, total=2), headers=me).json()["id"]
    assert shown(c, store, R1, cid)["mine"] == "none" and shown(c, store, R1, cid)["left"] == 2
    r = c.post(f"/api/resident/shops/coupons/{cid}/claim", headers=resident(R1))
    assert r.status_code == 201 and r.json()["mine"] == "usable" and r.json()["left"] == 1
    assert COUPON_PER_RESIDENT == 1
    assert c.post(f"/api/resident/shops/coupons/{cid}/claim", headers=resident(R1)).status_code == 409
    mine = c.get("/api/resident/shops/coupons", headers=resident(R1)).json()
    assert mine[0]["coupon_id"] == cid and mine[0]["state"] == "usable" and mine[0]["store"] == BREAKFAST

    g = goods(c, store, R1)
    small = place(c, store, [(g["热干面"], 1)], R1)  # 7 元，不够 10 元门槛：不用券
    assert (small["discount_fen"], small["pay_fen"], small["coupon"]) == (0, 700, "")
    big = place(c, store, [(g["热干面"], 2)], R1)  # 14 元，减 3 元
    assert (big["total_fen"], big["discount_fen"], big["pay_fen"], big["coupon"]) == (1400, 300, 1100, "满 10 减 3")
    assert shown(c, store, R1, cid)["mine"] == "used"
    again = place(c, store, [(g["热干面"], 2)], R1)  # 一种券一张，用掉了就不再减
    assert again["discount_fen"] == 0
    # 商户端看到的这单也是实付；今天的营业额按实收算
    board = c.get("/api/merchant/shop/today", headers=me).json()
    seen = next(o for o in board["orders"] if o["id"] == big["id"])
    assert (seen["discount_fen"], seen["pay_fen"]) == (300, 1100)
    listing = {x["id"]: x for x in c.get("/api/merchant/shop/coupons", headers=me).json()["items"]}
    assert (listing[cid]["claimed"], listing[cid]["used"], listing[cid]["gmv_fen"], listing[cid]["cost_fen"]) == (
        1,
        1,
        1100,
        300,
    )
    # 居民取消：券退回，下一单又能用
    assert c.post(f"/api/resident/shops/orders/{big['id']}/cancel", headers=resident(R1)).status_code == 200
    assert shown(c, store, R1, cid)["mine"] == "usable"
    assert place(c, store, [(g["热干面"], 2)], R1)["discount_fen"] == 300
    # 两张领完：第三个人领不了
    assert c.post(f"/api/resident/shops/coupons/{cid}/claim", headers=resident(R2)).status_code == 201
    r = c.post(f"/api/resident/shops/coupons/{cid}/claim", headers=resident(R3))
    assert r.status_code == 400 and "已领完" in r.json()["detail"]


def test_best_and_min_pay(c):
    me, store = owner(ZHOU), sid(ZHOU)
    a = c.post("/api/merchant/shop/coupons", json=coupon(None, 3000, 500), headers=me).json()["id"]
    b = c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 300, end=2), headers=me).json()["id"]
    for cid in (a, b):
        assert c.post(f"/api/resident/shops/coupons/{cid}/claim", headers=resident(R2)).status_code == 201
    g = goods(c, store, R2)
    o = place(c, store, [(g["卤鸭脖"], 1)], R2)  # 38 元：满 30 减 5 比无门槛减 3 省得多
    assert (o["discount_fen"], o["coupon"]) == (500, "满 30 减 5")
    o = place(c, store, [(g["卤豆干"], 1)], R2)  # 14 元：只够无门槛的
    assert (o["discount_fen"], o["coupon"]) == (300, "无门槛减 3")
    # 无门槛券减完至少付 0.01 元
    cheap = c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 10000), headers=me).json()["id"]
    c.post(f"/api/resident/shops/coupons/{cheap}/claim", headers=resident(R3))
    o = place(c, store, [(g["卤豆干"], 1)], R3)
    assert (o["discount_fen"], o["pay_fen"]) == (1400 - PAY_MIN_FEN, PAY_MIN_FEN)
    # 停发：不能再领，领了的照常能用
    c.post(f"/api/merchant/shop/coupons/{a}/stop", headers=me)
    r = c.post(f"/api/resident/shops/coupons/{a}/claim", headers=resident(R3))
    assert r.status_code == 400 and "已停发" in r.json()["detail"]
    assert a not in {x["id"] for x in c.get(f"/api/resident/shops/{store}", headers=resident(R3)).json()["coupons"]}


def test_active_max_and_internal(c):
    me = owner("小林理发")
    live = sum(
        x["status"] == "active" and x["state"] != "ended"
        for x in c.get("/api/merchant/shop/coupons", headers=me).json()["items"]
    )
    for _ in range(COUPON_ACTIVE_MAX - live):
        assert c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 100), headers=me).status_code == 201
    r = c.post("/api/merchant/shop/coupons", json=coupon(None, 0, 100), headers=me)
    assert r.status_code == 409 and f"最多 {COUPON_ACTIVE_MAX} 种" in r.json()["detail"]
    # 运营端经内部接口看全部商户的券，带商户名；后台、商户的令牌调不了
    data = c.get("/api/internal/shop/coupons", headers=bearer(SERVICE_TOKEN)).json()["items"]
    assert {"小林理发", BREAKFAST, ZHOU, "鲜多多生鲜"} <= {x["merchant"] for x in data}
    assert c.get("/api/internal/shop/coupons", headers=me).status_code == 401


def test_seeded_coupons(c):
    """演示数据：鲜多多、早餐铺、周记有券，有用券的单；用券的单营业额按实收算，演示居民在店里没有能自动用上的券。"""
    data = c.get("/api/internal/shop/coupons", headers=bearer(SERVICE_TOKEN)).json()["items"]
    seeded = {(x["merchant"], x["rule"]): x for x in data}
    fresh = seeded[("鲜多多生鲜", "满 30 减 5")]
    assert fresh["used"] > 0 and fresh["cost_fen"] == fresh["used"] * 500 and fresh["claimed"] == fresh["used"]
    assert seeded[(ZHOU, "满 40 减 5")]["state_name"] == "已结束"
    assert seeded[(ZHOU, "满 50 减 8")]["state_name"] == "已停发"
    store = sid(FRESH_EAST)
    page = c.get(f"/api/resident/shops/{store}", headers=resident(0)).json()
    assert page["coupons"] and all(x["mine"] != "usable" for x in page["coupons"])
