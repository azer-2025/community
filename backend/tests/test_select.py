"""社区优选（D-146）：每日优选下单、按批截单、限量、取消规则，礼盒送货上门，拼团接龙发起 / 参加 / 撤回 / 成团判定，
我的订单、产地溯源，演示数据补灌。时间用假时钟（routers/select.py 的 utcnow）。"""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from g2_kit import auth, new_house
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.select import SelectOrder, SelectOrigin, SelectProduct
from app.routers import select as router_mod
from app.rules import select as rules
from app.seed import select as seed_mod

# 北京时间 2026-11-20 10:00（UTC 02:00）：这一批 20 日 22:00 截单、21 日取


def utc(*args) -> datetime:
    """库里存的不带时区的 UTC。"""
    return datetime(*args, tzinfo=UTC).replace(tzinfo=None)


T0 = utc(2026, 11, 20, 2, 0)


@pytest.fixture
def clock(monkeypatch):
    now = {"t": T0}
    monkeypatch.setattr(router_mod, "utcnow", lambda: now["t"])
    return now


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


def product(**kw) -> int:
    base = {
        "kind": "daily",
        "name": "测试青菜",
        "emoji": "🥬",
        "color": "#34c759",
        "category": "veg",
        "spec": "约 500g / 份",
        "price_fen": 298,
        "orig_fen": 450,
        "stock": 5,
        "ways": ["pickup"],
    }
    with SessionLocal() as db:
        p = SelectProduct(**{**base, **kw})
        db.add(p)
        db.commit()
        return p.id


def order(c, who, *items, way="pickup"):
    body = {"items": [{"product_id": pid, "qty": qty} for pid, qty in items], "way": way}
    return c.post("/api/select/orders", json=body, headers=auth(who))


def brief(c, who, pid, kind="daily"):
    r = c.get(f"/api/select/products?kind={kind}", headers=auth(who))
    assert r.status_code == 200, r.text
    return next(p for p in r.json()["items"] if p["id"] == pid)


def test_order_batch_stock_and_cancel(c, clock):
    (me,) = new_house("优选甲")
    (other,) = new_house("优选乙")
    pid = product()

    r = order(c, me, (pid, 2))
    assert r.status_code == 200, r.text
    o = r.json()["orders"][0]
    assert (o["status"], o["status_text"], o["pickup_on"], o["amount"]) == ("booked", "已预订", "2026-11-21", 5.96)
    assert o["cutoff_at"] == "2026-11-20T22:00:00+08:00" and o["place"] == rules.PICKUP_POINT and o["can_cancel"]
    assert r.json()["pay"] == rules.PAY
    assert (brief(c, me, pid)["booked"], brief(c, me, pid)["left"]) == (2, 3)

    # 取消：不占份数了；别人的单取消不了
    assert c.post(f"/api/select/orders/{o['id']}/cancel", headers=auth(other)).status_code == 404
    r = c.post(f"/api/select/orders/{o['id']}/cancel", headers=auth(me))
    assert r.status_code == 200 and r.json()["status"] == "cancelled" and not r.json()["can_cancel"]
    assert brief(c, me, pid)["booked"] == 0
    assert c.post(f"/api/select/orders/{o['id']}/cancel", headers=auth(me)).json()["detail"] == "已取消的订单不能取消"

    # 限量 5 份
    assert order(c, me, (pid, 4)).status_code == 200
    r = order(c, other, (pid, 2))
    assert r.status_code == 409 and r.json()["detail"] == "「测试青菜」只剩 1 份了"
    assert order(c, other, (pid, 1)).status_code == 200
    assert order(c, other, (pid, 1)).json()["detail"] == "「测试青菜」这一批订完了"
    assert order(c, me, (pid, rules.QTY_MAX + 1)).status_code == 400

    # 过了 22:00：这一批截单了，取消不了；新下的单算下一批（22 日取），份数重新算
    mine = c.get("/api/select/mine", headers=auth(me)).json()["orders"]
    clock["t"] = T0 + timedelta(hours=12, minutes=30)
    booked = next(x for x in mine if x["status"] == "booked")
    r = c.post(f"/api/select/orders/{booked['id']}/cancel", headers=auth(me))
    assert r.status_code == 400 and "已经截单了" in r.json()["detail"]
    assert brief(c, me, pid)["booked"] == 0
    r = order(c, me, (pid, 3))
    assert r.status_code == 200 and r.json()["orders"][0]["pickup_on"] == "2026-11-22"


def test_cart_all_or_nothing_and_ways(c, clock):
    (me,) = new_house("优选丙")
    a, b = product(name="甲菜"), product(name="乙菜", stock=1)
    r = order(c, me, (a, 1), (b, 2))
    assert r.status_code == 409 and "乙菜" in r.json()["detail"]
    with SessionLocal() as db:
        assert not db.scalar(select(func.count()).select_from(SelectOrder).where(SelectOrder.product_id == a))
    r = order(c, me, (a, 1), (b, 1), (a, 1))  # 同一样合并成一单
    assert r.status_code == 200 and sorted(o["qty"] for o in r.json()["orders"]) == [1, 2]
    assert order(c, me, (a, 1), way="delivery").json()["detail"] == "「甲菜」只能到自提点取"
    assert order(c, me, (99999, 1)).status_code == 404


def test_gift_delivery_and_cutoff(c, clock):
    (me,) = new_house("优选丁")
    gift = product(
        kind="gift",
        name="测试礼盒",
        festival="spring",
        contents=["腊肉 1kg"],
        stock=10,
        ways=["pickup", "delivery"],
        cutoff_at=T0 + timedelta(days=3),
        ship_on=date(2026, 11, 25),
    )
    r = order(c, me, (gift, 1), way="delivery")
    assert r.status_code == 200, r.text
    o = r.json()["orders"][0]
    assert o["way_text"] == "送货上门" and o["place"].startswith("优选丁楼") and o["pickup_on"] == "2026-11-25"
    g = brief(c, me, gift, "gift")
    assert (g["festival_text"], g["booked"]) == ("春节", 1)
    clock["t"] = T0 + timedelta(days=3)
    assert order(c, me, (gift, 1)).json()["detail"] == "「测试礼盒」已经截止预订了"
    assert c.post(f"/api/select/orders/{o['id']}/cancel", headers=auth(me)).status_code == 400


def test_product_detail_and_origin(c, clock):
    (me,) = new_house("优选戊")
    pid = product(name="溯源西红柿")
    plain = product(name="没溯源的菜")
    with SessionLocal() as db:
        db.add(
            SelectOrigin(
                product_id=pid,
                place="湖北 武汉 黄陂",
                farm="番茄基地",
                made_on=date(2026, 11, 19),
                lab="检测站",
                report_no="JC1",
                checks=[{"item": "农药残留", "result": "未检出"}],
                verdict="合格",
                steps=[{"step": "采摘", "at": "2026-11-19T05:00:00+08:00", "text": "采摘"}],
            )
        )
        db.commit()
    d = c.get(f"/api/select/products/{pid}", headers=auth(me)).json()
    assert d["has_origin"] and d["origin"]["place"] == "湖北 武汉 黄陂" and d["pickup_hours"] == rules.PICKUP_HOURS
    assert c.get(f"/api/select/products/{plain}", headers=auth(me)).json()["origin"] is None
    o = c.get(f"/api/select/origins/{pid}", headers=auth(me)).json()
    assert o["origin"]["checks"][0]["result"] == "未检出" and o["origin"]["steps"][0]["step"] == "采摘"
    assert c.get(f"/api/select/origins/{plain}", headers=auth(me)).status_code == 404
    items = c.get("/api/select/origins", headers=auth(me)).json()["items"]
    assert any(i["id"] == pid and i["origin"]["farm"] == "番茄基地" for i in items)
    assert all(i["id"] != plain for i in items)


def new_group(c, who, **kw):
    body = {
        "title": "大闸蟹 3 人成团",
        "price": 68,
        "unit": "对",
        "target": 3,
        "deadline": "2026-11-22T20:00:00",  # 北京时间
        "intro": "周六到",
        "emoji": "🦀",
        "qty": 2,
        **kw,
    }
    return c.post("/api/select/groups", json=body, headers=auth(who))


def test_group_join_withdraw_formed(c, clock):
    (starter,) = new_house("接龙甲")
    (b,) = new_house("接龙乙")
    (d,) = new_house("接龙丙")

    assert new_group(c, starter, target=1).status_code == 400
    assert new_group(c, starter, deadline="2026-11-20T10:30:00").json()["detail"] == "截止时间至少要在 1 小时以后"
    assert new_group(c, starter, deadline="2026-11-28T10:30:00").status_code == 400
    assert new_group(c, starter, title="").status_code == 400

    r = new_group(c, starter)
    assert r.status_code == 200, r.text
    g = r.json()
    assert g["deadline"] == "2026-11-22T20:00:00+08:00" and g["status"] == "open" and g["people"] == 1
    assert g["joins"][0] | {"at": None} == {
        "no": 1,
        "name": "接邻居",
        "building": "接龙甲楼",
        "qty": 2,
        "mine": True,
        "starter": True,
        "at": None,
    }
    gid = g["id"]
    assert c.post(f"/api/select/groups/{gid}/withdraw", headers=auth(starter)).json()["detail"] == (
        "你是发起人，不能撤回自己的接龙"
    )

    assert c.post(f"/api/select/groups/{gid}/join", json={"qty": 0}, headers=auth(b)).status_code == 400
    r = c.post(f"/api/select/groups/{gid}/join", json={"qty": 1}, headers=auth(b))
    assert r.json()["people"] == 2 and r.json()["my_qty"] == 1
    r = c.post(f"/api/select/groups/{gid}/join", json={"qty": 3}, headers=auth(b))  # 改份数，顺序不变
    assert r.json()["people"] == 2 and r.json()["total_qty"] == 5 and r.json()["joins"][1]["qty"] == 3

    r = c.post(f"/api/select/groups/{gid}/join", json={"qty": 1}, headers=auth(d))
    assert (r.json()["status"], r.json()["status_text"]) == ("formed", "已成团")

    # 撤回：人数掉回 2，又变回接龙中；再接排到最后
    clock["t"] = T0 + timedelta(minutes=5)
    r = c.post(f"/api/select/groups/{gid}/withdraw", headers=auth(b))
    assert r.json()["status"] == "open" and r.json()["people"] == 2 and r.json()["my_qty"] == 0
    assert c.post(f"/api/select/groups/{gid}/withdraw", headers=auth(b)).status_code == 400
    r = c.post(f"/api/select/groups/{gid}/join", json={"qty": 1}, headers=auth(b))
    assert [j["building"] for j in r.json()["joins"]] == ["接龙甲楼", "接龙丙楼", "接龙乙楼"]

    mine = c.get("/api/select/mine", headers=auth(b)).json()
    assert [x["id"] for x in mine["groups"]] == [gid]

    # 截止后：不能接、不能撤；人数到了还是已成团
    clock["t"] = utc(2026, 11, 22, 12, 0)
    assert c.post(f"/api/select/groups/{gid}/join", json={"qty": 1}, headers=auth(b)).status_code == 400
    assert c.post(f"/api/select/groups/{gid}/withdraw", headers=auth(b)).status_code == 400
    r = c.get(f"/api/select/groups/{gid}", headers=auth(b)).json()
    assert r["closed"] and r["status"] == "formed"


def test_group_failed_when_short(c, clock):
    (starter,) = new_house("接龙丁")
    gid = new_group(c, starter, target=5).json()["id"]
    clock["t"] = utc(2026, 11, 22, 12, 1)
    r = c.get(f"/api/select/groups/{gid}", headers=auth(starter)).json()
    assert (r["status"], r["status_text"]) == ("failed", "未成团")
    listed = c.get("/api/select/groups", headers=auth(starter)).json()["items"]
    assert any(g["id"] == gid for g in listed)  # 最近 7 天截止的也列着


def test_seed_and_backfill(c):
    with SessionLocal() as db:
        demo = seed_mod._demo(db)
        if demo is None:
            pytest.skip("测试库里没有演示居民")
        assert seed_mod.backfill(db) in (
            "都有了，跳过",
            "整套补上了",
            "补了这一批邻居订单",
            "补了接龙",
            "补了这一批邻居订单、接龙",
        )
        assert seed_mod.backfill(db) == "都有了，跳过"
        statuses = set(db.scalars(select(SelectOrder.status).where(SelectOrder.resident_id == demo.id)))
        assert {"booked", "arrived", "picked", "cancelled"} <= statuses
        assert db.scalar(select(func.count()).select_from(SelectOrigin)) >= len(seed_mod.DAILY)
