"""预约排号（D-222，docs/rules/shop.md「预约排号」）：店长开排号、开预约，居民取号、看前面几位、不排了，商户叫号、到店、过号；
居民约时段（过了的、约满的约不了，同一天一家店只约一个），商户标到店、没来、取消（写原因）；店员只管本门店。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.shop import ShopBooking, ShopBookingSetting, ShopQueue
from app.rules.shop import BOOK_DAYS, SLOT_CAPACITY_MAX
from app.security import create_merchant_token, create_resident_token
from app.timeutil import cn_today

ZHOU, FRESH_EAST, FRESH_SOUTH = "周记卤味", "鲜多多生鲜（东门店）", "鲜多多生鲜（南门店）"  # 演示数据没给这几家开
R1, R2, R3 = -4, -5, -6  # 排在后面的居民，别的测试文件不碰
M = "/api/merchant/shop"
S = "/api/resident/shops"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        with SessionLocal() as db:  # 测试不受跑的时间影响：门店全天营业
            for s in db.scalars(select(MerchantStore)):
                s.hours, s.is_open = "00:00–23:59", True
            db.commit()
        yield client_
        with SessionLocal() as db:  # 收尾：关掉、删掉这里开的排号预约（演示数据开的别家不动）
            mine = [sid(ZHOU), sid(FRESH_SOUTH)]
            for model in (ShopQueue, ShopBooking, ShopBookingSetting):
                for row in db.scalars(select(model).where(model.store_id.in_(mine))):
                    db.delete(row)
            db.commit()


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


def setting(c, who, store: str, **kw):
    body = {"queue_on": True, "booking_on": True, "slot_minutes": 60, "slot_capacity": 1, **kw}
    return c.put(f"{M}/booking/{sid(store)}/setting", json=body, headers=who)


def test_closed_by_default(c):
    page = c.get(f"{S}/{sid(ZHOU)}", headers=resident(R1)).json()["booking"]
    assert page == {
        "queue_on": False,
        "booking_on": False,
        "waiting": 0,
        "my_ticket": None,
        "my_bookings": [],
        "days": [],
    }
    assert c.post(f"{S}/{sid(ZHOU)}/queue", headers=resident(R1)).status_code == 409
    tomorrow = str(cn_today() + timedelta(days=1))
    body = {"day": tomorrow, "slot": "10:00"}
    assert c.post(f"{S}/{sid(ZHOU)}/bookings", json=body, headers=resident(R1)).status_code == 409


def test_setting_checks(c):
    boss = owner(ZHOU)
    assert setting(c, boss, ZHOU, slot_minutes=45).status_code == 400
    assert setting(c, boss, ZHOU, slot_capacity=SLOT_CAPACITY_MAX + 1).status_code == 400
    assert setting(c, clerk("13900000202"), FRESH_EAST).status_code == 403, "店员不能改设置"
    assert setting(c, boss, FRESH_EAST).status_code == 404, "别家的门店"
    r = setting(c, boss, ZHOU)
    assert r.status_code == 200 and r.json()["setting"]["queue_on"] and len(r.json()["days"]) == BOOK_DAYS


def test_queue_flow(c):
    boss = owner(ZHOU)
    setting(c, boss, ZHOU)
    store = sid(ZHOU)
    first = c.post(f"{S}/{store}/queue", headers=resident(R1))
    assert first.status_code == 201, first.text
    mine = first.json()["my_ticket"]
    assert mine["ahead"] == 0 and mine["status"] == "waiting"
    assert c.post(f"{S}/{store}/queue", headers=resident(R1)).status_code == 409, "同一家店同时只能排一个号"
    second = c.post(f"{S}/{store}/queue", headers=resident(R2)).json()["my_ticket"]
    assert second["no"] == mine["no"] + 1 and second["ahead"] == 1

    page = c.post(f"{M}/booking/{store}/call", headers=boss).json()
    called = next(t for t in page["queue"] if t["id"] == mine["id"])
    assert called["status"] == "called" and "尾号" in called["who"]
    assert c.get(f"{S}/{store}", headers=resident(R2)).json()["booking"]["my_ticket"]["ahead"] == 1, "叫到了还算在排"
    c.post(f"{M}/queue/{mine['id']}/serve", headers=boss)
    assert c.get(f"{S}/{store}", headers=resident(R2)).json()["booking"]["my_ticket"]["ahead"] == 0
    assert c.post(f"{M}/queue/{mine['id']}/skip", headers=boss).status_code == 409, "到店了不能再过号"
    left = c.post(f"{S}/queue/{second['id']}/cancel", headers=resident(R2)).json()
    assert left["my_ticket"] is None and left["waiting"] == 0
    assert c.post(f"{M}/booking/{store}/call", headers=boss).status_code == 409, "没有等着的号"
    assert c.post(f"{S}/queue/{second['id']}/cancel", headers=resident(R1)).status_code == 404, "别人的号"
    assert c.post(f"{M}/queue/{mine['id']}/serve", headers=owner("鲜多多生鲜")).status_code == 404


def test_booking_flow(c):
    boss = owner(ZHOU)
    setting(c, boss, ZHOU, slot_capacity=1)
    store = sid(ZHOU)
    day = str(cn_today() + timedelta(days=1))
    slots = c.get(f"{S}/{store}/slots", params={"day": day}, headers=resident(R1)).json()
    assert slots[0]["slot"] == "00:00" and slots[-1]["slot"] == "22:00" and all(not s["past"] for s in slots)
    r = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "10:00", "note": "要两斤鸭脖"}, headers=resident(R1))
    assert r.status_code == 201, r.text
    mine = r.json()["my_bookings"][0]
    assert mine["slot"] == "10:00" and mine["status"] == "booked"
    full = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "10:00"}, headers=resident(R2))
    assert full.status_code == 409 and "约满" in full.json()["detail"]
    again = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "11:00"}, headers=resident(R1))
    assert again.status_code == 409, "同一天同一家店只约一个"
    bad = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "10:30"}, headers=resident(R2))
    assert bad.status_code == 400, "不是整格的时段"
    far = str(cn_today() + timedelta(days=BOOK_DAYS))
    assert c.post(f"{S}/{store}/bookings", json={"day": far, "slot": "10:00"}, headers=resident(R2)).status_code == 400
    yesterday = str(cn_today() - timedelta(days=1))
    assert (
        c.post(f"{S}/{store}/bookings", json={"day": yesterday, "slot": "10:00"}, headers=resident(R2)).status_code
        == 400
    )

    page = c.get(f"{M}/booking", params={"store_id": store, "day": day}, headers=boss).json()
    row = next(b for b in page["bookings"] if b["id"] == mine["id"])
    assert row["note"] == "要两斤鸭脖" and next(s for s in page["slots"] if s["slot"] == "10:00")["left"] == 0
    assert c.post(f"{M}/bookings/{mine['id']}/cancel", json={"reason": ""}, headers=boss).status_code == 400
    done = c.post(f"{M}/bookings/{mine['id']}/cancel", json={"reason": "那天卤味没做"}, headers=boss).json()
    row = next(b for b in done["bookings"] if b["id"] == mine["id"])
    assert row["status"] == "cancelled" and row["cancelled_by"] == "merchant"
    seen = c.get(f"{S}/{store}", headers=resident(R1)).json()["booking"]["my_bookings"]
    assert [(x["status"], x["cancel_reason"]) for x in seen] == [("cancelled", "那天卤味没做")], (
        "店里取消的居民看得到原因"
    )

    r = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "10:00"}, headers=resident(R2))
    assert r.status_code == 201, "取消了的那格空出来了"
    b2 = r.json()["my_bookings"][0]
    early = c.post(f"{M}/bookings/{b2['id']}/arrive", json={}, headers=boss)
    assert early.status_code == 409 and "到那天" in early.json()["detail"], "明天的预约今天不能点到店"
    assert c.post(f"{M}/bookings/{b2['id']}/no_show", json={}, headers=boss).status_code == 409
    with SessionLocal() as db:  # 到了预约那天
        db.get(ShopBooking, b2["id"]).day = cn_today()
        db.commit()
    assert c.post(f"{M}/bookings/{b2['id']}/arrive", json={}, headers=boss).status_code == 200
    assert c.post(f"{S}/bookings/{b2['id']}/cancel", headers=resident(R2)).status_code == 409, "到店了取消不了"
    r3 = c.post(f"{S}/{store}/bookings", json={"day": day, "slot": "12:00"}, headers=resident(R3)).json()
    b3 = r3["my_bookings"][0]
    assert c.post(f"{S}/bookings/{b3['id']}/cancel", headers=resident(R3)).json()["my_bookings"] == []


def test_clerk_only_own_store(c):
    boss = owner("鲜多多生鲜")
    setting(c, boss, FRESH_SOUTH)
    east = clerk("13900000202")
    page = c.get(f"{M}/booking", headers=east).json()
    assert [s["name"] for s in page["stores"]] == [FRESH_EAST] and page["store_id"] == sid(FRESH_EAST)
    assert c.get(f"{M}/booking", params={"store_id": sid(FRESH_SOUTH)}, headers=east).status_code == 404
    assert c.post(f"{M}/booking/{sid(FRESH_SOUTH)}/call", headers=east).status_code == 404


def test_seeded(c):
    """演示数据：小林理发开了排号和预约（每格 30 分钟、2 位），明天起有人约；老街坊只开了排号。"""
    with SessionLocal() as db:
        barber = db.scalar(select(ShopBookingSetting).where(ShopBookingSetting.store_id == sid("小林理发")))
        breakfast = db.scalar(select(ShopBookingSetting).where(ShopBookingSetting.store_id == sid("老街坊早餐铺")))
        later = db.scalar(
            select(ShopBooking).where(ShopBooking.store_id == sid("小林理发"), ShopBooking.day > cn_today()).limit(1)
        )
    assert barber.queue_on and barber.booking_on and barber.slot_minutes == 30 and barber.slot_capacity == 2
    assert breakfast.queue_on and not breakfast.booking_on
    assert later is not None and later.status == "booked"
