"""居民收到的消息、我的预约排号（D-229，docs/rules/shop.md「居民收到的消息」）。

商户接单、备好、取消订单，叫号，取消预约，回复评价，居民端「消息」里各收到一条站内信，点进去是订单或店铺页；
预约当天早上的提醒；「我的预约排号」一页看到各家店的号和预约。
用好邻居便利店（演示数据没开排号预约）和最后几位居民，收尾删掉这里开的排号预约。
"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.notify import NotifyMessage
from app.models.shop import ShopBooking, ShopBookingSetting, ShopQueue
from app.security import create_merchant_token, create_resident_token
from app.services import jobs
from app.timeutil import cn_today, utcnow

STORE, MERCHANT = "好邻居便利店", "好邻居便利店"
R1, R2 = -7, -8  # 别的测试文件不碰的两位居民
M = "/api/merchant/shop"
S = "/api/resident/shops"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        with SessionLocal() as db:  # 测试不受跑的时间影响：门店全天营业
            s = db.scalar(select(MerchantStore).where(MerchantStore.name == STORE))
            s.hours, s.is_open = "00:00–23:59", True
            db.commit()
        yield client_
        with SessionLocal() as db:
            for model in (ShopQueue, ShopBooking, ShopBookingSetting):
                for row in db.scalars(select(model).where(model.store_id == sid())):
                    db.delete(row)
            db.commit()


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def boss() -> dict[str, str]:
    with SessionLocal() as db:
        m = db.scalar(select(Merchant.id).where(Merchant.name == MERCHANT))
        u = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m, MerchantUser.role == "owner"))
        return bearer(create_merchant_token(u.id))


def who(i: int) -> Resident:
    with SessionLocal() as db:
        return db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()[i]


def resident(i: int) -> dict[str, str]:
    r = who(i)
    return bearer(create_resident_token(r.id, r.house_id))


def sid() -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == STORE))


def inbox(i: int, after: int) -> list[NotifyMessage]:
    """这位居民 after 之后收到的周边好店站内信，先收到的在前。"""
    with SessionLocal() as db:
        return list(
            db.scalars(
                select(NotifyMessage)
                .where(
                    NotifyMessage.biz == "shops",
                    NotifyMessage.target == "resident",
                    NotifyMessage.target_id == who(i).id,
                    NotifyMessage.id > after,
                )
                .order_by(NotifyMessage.id)
            )
        )


def last_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(NotifyMessage.id).order_by(NotifyMessage.id.desc()).limit(1)) or 0


def place(c, i: int, mode: str = "pickup") -> dict:
    items = c.get(f"{S}/{sid()}", headers=resident(i)).json()["items"]
    body = {"items": [{"product_id": items[0]["id"], "qty": 2}], "mode": mode, "note": ""}
    r = c.post(f"{S}/{sid()}/orders", json=body, headers=resident(i))
    assert r.status_code == 201, r.text
    return r.json()


def here(c, i: int) -> dict:
    """「我的预约排号」里在这家店的（演示数据里这位居民在别家也可能取了号、约了）。"""
    page = c.get(f"{S}/bookings", headers=resident(i)).json()
    return {k: [x for x in v if x["store"]["name"] == STORE] for k, v in page.items()}


def act(c, order_id: int, action: str, reason: str = ""):
    r = c.post(f"{M}/orders/{order_id}/{action}", json={"reason": reason}, headers=boss())
    assert r.status_code == 200, r.text


def test_order_progress(c):
    start = last_id()
    o = place(c, R1)
    assert inbox(R1, start) == [], "自己下单不发"
    act(c, o["id"], "accept")
    act(c, o["id"], "ready")
    act(c, o["id"], "done")
    got = inbox(R1, start)
    assert [m.title for m in got] == [f"{STORE}接单了", f"{STORE}：可以来取了"], "完成不发"
    assert all(m.channel == "app" and m.link == f"/s/shops/orders/{o['id']}" for m in got)
    assert o["no"] in got[0].body and f"到店报「{o['no']}」取货" in got[1].body

    d = place(c, R1, "delivery")
    act(c, d["id"], "accept")
    act(c, d["id"], "ready")
    assert inbox(R1, start)[-1].title == f"{STORE}出发送货了"

    x = place(c, R1)
    act(c, x["id"], "cancel", "今天卖完了")
    last = inbox(R1, start)[-1]
    assert (last.title, last.link) == (f"{STORE}取消了你的订单", f"/s/shops/orders/{x['id']}")
    assert "原因：今天卖完了" in last.body
    mine = place(c, R1)  # 居民自己取消不发
    before = last_id()
    assert c.post(f"{S}/orders/{mine['id']}/cancel", headers=resident(R1)).status_code == 200
    assert inbox(R1, before) == []


def test_review_reply_once(c):
    o = place(c, R2)
    for action in ("accept", "ready", "done"):
        act(c, o["id"], action)
    r = c.post(f"{S}/orders/{o['id']}/review", json={"stars": 2, "text": "等太久了"}, headers=resident(R2))
    assert r.status_code == 201, r.text
    rid = r.json()["review"]["id"]
    start = last_id()
    url = f"{M}/reviews/shop/{rid}/reply"
    assert c.post(url, json={"text": "抱歉，这两天人手紧"}, headers=boss()).status_code == 200
    assert c.post(url, json={"text": "抱歉，这两天人手紧，已经加人了"}, headers=boss()).status_code == 200
    got = inbox(R2, start)
    assert [(m.title, m.body, m.link) for m in got] == [
        (f"{STORE}回复了你的评价", "抱歉，这两天人手紧", f"/s/shops/orders/{o['id']}")
    ], "改回复不再发"


def test_queue_booking_and_my_page(c):
    store = sid()
    r = c.put(
        f"{M}/booking/{store}/setting",
        json={"queue_on": True, "booking_on": True, "slot_minutes": 60, "slot_capacity": 2},
        headers=boss(),
    )
    assert r.status_code == 200, r.text
    start = last_id()
    ticket = c.post(f"{S}/{store}/queue", headers=resident(R1)).json()["my_ticket"]
    c.post(f"{M}/booking/{store}/call", headers=boss())
    called = inbox(R1, start)
    assert [(m.title, m.link) for m in called] == [(f"{STORE}叫到你了", f"/s/shops/store/{store}")]
    assert f"{ticket['no']} 号" in called[0].body

    tomorrow = cn_today() + timedelta(days=1)
    b1 = c.post(f"{S}/{store}/bookings", json={"day": str(tomorrow), "slot": "10:00"}, headers=resident(R1)).json()
    b1 = b1["my_bookings"][0]
    b2 = c.post(
        f"{S}/{store}/bookings", json={"day": str(tomorrow + timedelta(days=1)), "slot": "11:00"}, headers=resident(R1)
    ).json()["my_bookings"][-1]
    c.post(f"{M}/bookings/{b2['id']}/cancel", json={"reason": "那天停电"}, headers=boss())
    last = inbox(R1, start)[-1]
    assert last.title == f"{STORE}取消了你的预约" and "11:00 的预约，原因：那天停电" in last.body

    page = here(c, R1)
    assert [(t["no"], t["status"]) for t in page["tickets"]] == [(ticket["no"], "called")]
    assert [(b["id"], b["status"]) for b in page["upcoming"]] == [(b1["id"], "booked"), (b2["id"], "cancelled")]
    assert page["upcoming"][1]["cancel_reason"] == "那天停电"
    assert here(c, R2) == {"tickets": [], "upcoming": [], "past": []}, "只看得到自己的"

    # 预约当天早上提醒：把这个预约挪到今天，跑一次定时任务
    with SessionLocal() as db:
        db.get(ShopBooking, b1["id"]).day = cn_today()
        db.commit()
    before = last_id()
    run = jobs.run("shop.booking_remind", utcnow())
    assert run.ok and run.count >= 1
    got = [m for m in inbox(R1, before) if STORE in m.title]  # 演示数据里这位居民在别家也可能约了今天
    assert [m.title for m in got] == [f"今天 10:00 在{STORE}有预约"] and got[0].link == f"/s/shops/store/{store}"

    c.post(f"{S}/bookings/{b1['id']}/cancel", headers=resident(R1))  # 自己取消的进「以前的」
    page = here(c, R1)
    assert [b["id"] for b in page["past"]] == [b1["id"]] and [b["id"] for b in page["upcoming"]] == [b2["id"]]
