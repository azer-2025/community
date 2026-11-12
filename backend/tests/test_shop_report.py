"""AI 店长 · 经营分析（D-216，docs/rules/shop.md「经营报告」「爆品与滞销」「补货建议」「排班建议」「销售数据来源」）。

数字类的用一家新建的测试商户、一段固定的过去日期（2025 年 3 月），自己造订单和收银数据，逐项核对；
演示库里 5 家商户的日报再用另一种算法（直接按表加总）对一遍。店员权限（B4-51）、推送（B3-55）、手工录入（B5-51）。
"""

from datetime import UTC, date, datetime, time, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.notify import NotifyMessage
from app.models.shop import (
    ShopHourlyOrders,
    ShopOrder,
    ShopOrderItem,
    ShopProduct,
    ShopReport,
    ShopSale,
    ShopSalesPeriod,
    ShopStock,
)
from app.rules.shop import STAFF_CAPACITY
from app.security import create_merchant_token
from app.seed.merchant import MERCHANTS
from app.services import jobs, shop_report
from app.timeutil import CN, cn_today

D = date(2025, 3, 5)  # 周三
WEEK = (date(2025, 3, 3), date(2025, 3, 9))


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def bearer(user_id: int) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_merchant_token(user_id)}"}


def at(day: date, hour: int, minute: int = 0) -> datetime:
    """北京时间 → 库里存的 UTC。"""
    return datetime.combine(day, time(hour, minute), CN).astimezone(UTC).replace(tzinfo=None)


@pytest.fixture(scope="module")
def shopx(c):
    """测试商户「测试面馆」：两家门店（甲、乙），店长、甲店店员；商品面、粉、蛋。"""
    with SessionLocal() as db:
        m = Merchant(
            name="测试面馆",
            credit_code="92420105MA4TEST01X",
            contact_name="测",
            contact_phone="13800009901",
            category="餐饮",
            status="approved",
        )
        m.stores = [
            MerchantStore(name="测试面馆甲", address="甲", hours="06:00–14:00"),
            MerchantStore(name="测试面馆乙", address="乙", hours="06:00–14:00"),
        ]
        db.add(m)
        db.flush()
        a, b = m.stores
        owner = MerchantUser(merchant_id=m.id, phone="13800009901", name="店长", role="owner")
        clerk = MerchantUser(merchant_id=m.id, phone="13800009902", name="店员", role="clerk", store_id=a.id)
        db.add_all([owner, clerk])
        goods = {}
        for s in (a, b):
            for name, price in (("面", 800), ("粉", 900), ("蛋", 200)):
                p = ShopProduct(store_id=s.id, name=name, category="主食", price_fen=price)
                db.add(p)
                db.flush()
                goods[(s.name[-1], name)] = p
        resident = db.scalars(select(Resident).where(Resident.activated)).first()
        no = iter(range(1, 1000))

        def order(store, day, hour, lines, status="done"):
            o = ShopOrder(
                store_id=store.id,
                resident_id=resident.id,
                day=day,
                day_no=next(no),
                mode="pickup",
                status=status,
                total_fen=sum(goods[(store.name[-1], n)].price_fen * q for n, q in lines),
                created_at=at(day, hour),
                items=[
                    ShopOrderItem(
                        product_id=goods[(store.name[-1], n)].id,
                        name=n,
                        price_fen=goods[(store.name[-1], n)].price_fen,
                        quantity=q,
                    )
                    for n, q in lines
                ],
            )
            db.add(o)

        def period(store, start, end, revenue, orders, sales, source="pospal"):
            p = ShopSalesPeriod(
                store_id=store.id,
                start_date=start,
                end_date=end,
                source=source,
                revenue_fen=revenue,
                orders=orders,
                uploaded_by=owner.id,
            )
            p.sales = [
                ShopSale(product_id=goods[(store.name[-1], n)].id, quantity=q, amount_fen=amt) for n, q, amt in sales
            ]
            db.add(p)
            db.flush()
            return p

        db.flush()
        # D 当天：甲店 2 单好店（一单取消不算）+ 收银 1 份；乙店 1 单好店
        order(a, D, 7, [("面", 2), ("蛋", 1)])  # 1800
        order(a, D, 8, [("粉", 1)])  # 900
        order(a, D, 9, [("面", 5)], status="cancelled")
        order(b, D, 7, [("面", 1)])  # 800
        period(a, D, D, 10000, 5, [("面", 6, 4800), ("粉", 2, 1800), ("蛋", 5, 1000)])
        # 一份好几天的汇总（3-3 到 3-9）：不进日报，进周报
        period(b, WEEK[0], WEEK[1], None, None, [("粉", 10, 9000)])
        # 前一天、上周同一天
        order(a, D - timedelta(days=1), 7, [("面", 1)])  # 800
        period(a, D - timedelta(days=1), D - timedelta(days=1), 6000, 4, [("面", 3, 2400)])
        order(a, D - timedelta(days=7), 7, [("面", 1), ("粉", 1)])  # 1700
        # 补货：甲店的面 3-8 盘点剩 20，3-9 卖了 9；最近 7 天（3-3～3-9）面一共卖了 6+2+1+3+9=21... 见 test_restock
        db.add(ShopStock(product_id=goods[("甲", "面")].id, on_date=date(2025, 3, 8), quantity=20))
        db.add(ShopStock(product_id=goods[("甲", "蛋")].id, on_date=date(2025, 3, 8), quantity=100))
        period(a, date(2025, 3, 9), date(2025, 3, 9), None, 3, [("面", 9, 7200)])
        # 排班：乙店 3 月每个工作日 7 点 40 单、8 点 10 单（餐饮每人每小时 20 单）
        for i in range(31):
            d = date(2025, 3, 1) + timedelta(days=i)
            if d.weekday() < 5:
                db.add(ShopHourlyOrders(store_id=b.id, on_date=d, hour=7, orders=40))
                db.add(ShopHourlyOrders(store_id=b.id, on_date=d, hour=8, orders=10))
        db.commit()
        return {"owner": owner.id, "clerk": clerk.id, "a": a.id, "b": b.id, "merchant": m.id}


def test_daily_numbers(c, shopx):
    r = c.get(f"/api/merchant/shop/report?kind=day&day={D}", headers=bearer(shopx["owner"])).json()
    assert (r["start"], r["end"], r["label"]) == ("2025-03-05", "2025-03-05", "3月5日")
    # 好店：甲 1800 + 900，乙 800 = 3500，3 单；收银：10000，5 笔。好几天的汇总不进日报
    assert r["shop"] == {"revenue_fen": 3500, "orders": 3}
    assert r["pos"] == {"revenue_fen": 10000, "orders": 5}
    assert (r["revenue_fen"], r["orders"], r["avg_fen"]) == (13500, 8, round(13500 / 8))
    prev, last_week = r["compare"]
    assert prev["label"] == "比前一天" and prev["before"]["revenue_fen"] == 6800  # 800 + 6000
    assert prev["revenue_pct"] == round((13500 - 6800) / 6800 * 100)
    assert prev["orders_pct"] == round((8 - 5) / 5 * 100)
    assert last_week["label"] == "比上周同一天" and last_week["before"]["revenue_fen"] == 1700
    # 爆品：面 2+1+6=9 份，蛋 1+5=6，粉 1+2=3
    assert [(t["name"], t["qty"]) for t in r["top"]] == [("面", 9), ("蛋", 6), ("粉", 3)]
    assert len(r["trend"]) == 14 and r["trend"][-1] == {"day": "2025-03-05", "revenue_fen": 13500, "orders": 8}
    assert r["trend"][-2]["revenue_fen"] == 6800
    assert [s["name"] for s in r["stores"]] == ["测试面馆甲", "测试面馆乙"]
    assert sum(s["revenue_fen"] for s in r["stores"]) == r["revenue_fen"]
    assert "面卖得最好（9 份）" in r["advice"][0]
    assert r["text"].startswith("【测试面馆 · 3月5日日报】")


def test_week_and_month(c, shopx):
    h = bearer(shopx["owner"])
    w = c.get(f"/api/merchant/shop/report?kind=week&day={D}", headers=h).json()
    assert (w["start"], w["end"]) == ("2025-03-03", "2025-03-09")
    # 周：好店 3500 + 800（3-4）；收银 10000 + 6000 + 9000（汇总）+ 7200（3-9）
    assert w["revenue_fen"] == 3500 + 800 + 10000 + 6000 + 9000 + 7200
    assert w["orders"] == 3 + 1 + 5 + 4 + 3  # 汇总那份没写笔数，不算
    assert w["avg_fen"] == round((3500 + 800 + 10000 + 6000 + 7200) / 16)
    assert w["compare"][0]["label"] == "比上一周" and w["compare"][0]["before"]["revenue_fen"] == 1700
    assert len(w["trend"]) == 7 and any("好几天的汇总" in n for n in w["notes"])
    m = c.get(f"/api/merchant/shop/report?kind=month&day={D}", headers=h).json()
    assert (m["start"], m["end"], m["label"]) == ("2025-03-01", "2025-03-31", "2025年3月")
    assert m["revenue_fen"] == w["revenue_fen"]  # 3 月的数都在这一周
    assert m["compare"][0]["label"] == "比上个月" and m["compare"][0]["before"]["revenue_fen"] == 1700  # 2-26
    assert len(m["trend"]) == 31
    assert c.get("/api/merchant/shop/report?kind=year", headers=h).status_code == 400
    future = cn_today() + timedelta(days=3)
    assert c.get(f"/api/merchant/shop/report?kind=day&day={future}", headers=h).status_code == 400


def test_store_filter_and_clerk(c, shopx):
    """多门店（B5-49）：选一家只看那一家；店员只看自己门店的日报（B4-51）。"""
    one = c.get(f"/api/merchant/shop/report?day={D}&store_id={shopx['b']}", headers=bearer(shopx["owner"])).json()
    assert one["revenue_fen"] == 800 and one["stores"] == []
    clerk = bearer(shopx["clerk"])
    mine = c.get(f"/api/merchant/shop/report?day={D}", headers=clerk).json()
    assert mine["revenue_fen"] == 1800 + 900 + 10000 and mine["text"].startswith("【测试面馆甲")
    assert c.get(f"/api/merchant/shop/report?store_id={shopx['b']}", headers=clerk).status_code == 404
    other = c.get("/api/merchant/shop/report?store_id=1", headers=bearer(shopx["owner"]))
    assert other.status_code == 404  # 别家的门店


def test_clerk_cannot_change_or_analyse(c, shopx):
    """店员只看日报、不改数据（B4-51）：分析、导入、手工录、推送来的报告、营销内容都不行。"""
    h = bearer(shopx["clerk"])
    for path in (
        "/api/merchant/shop/analysis/products",
        "/api/merchant/shop/analysis/restock",
        "/api/merchant/shop/analysis/staffing",
        "/api/merchant/shop/reports",
        "/api/merchant/shop/meta",
        "/api/merchant/marketing/contents",
        "/api/merchant/marketing/meta",
    ):
        assert c.get(path, headers=h).status_code == 403, path
    body = {"store_id": shopx["a"], "day": str(cn_today()), "revenue_fen": 100, "orders": 1, "items": []}
    assert c.put("/api/merchant/shop/manual", json=body, headers=h).status_code == 403
    assert c.post("/api/merchant/marketing/contents/1/confirm", headers=h).status_code == 403
    assert c.get("/api/merchant/shop/today", headers=h).status_code == 200  # 接单照常（D-215）


def test_hot_and_slow(shopx):
    with SessionLocal() as db:
        got = shop_report.hot_slow(db, [shopx["a"], shopx["b"]], end=WEEK[1])
    # 3-3～3-9：面 3-5 甲 2 + 乙 1 + 甲收银 6，3-4 好店 1 + 收银 3，3-9 收银 9 = 22（取消的 5 份不算）；
    # 粉 1+2+10(汇总)=13；蛋 1+5=6
    assert [(h["name"], h["qty"]) for h in got["hot"]] == [("面", 22), ("粉", 13), ("蛋", 6)]
    assert got["hot"][0]["prev_qty"] == 1 and got["hot"][0]["change_pct"] == 2100  # 上周（2-24～3-2）面 1 份
    assert got["avg_qty"] == round((22 + 13 + 6) / 3, 1)
    assert [s["name"] for s in got["slow"]] == []  # 最少的蛋 6 份 > 平均 14 × 0.3
    with SessionLocal() as db:
        got = shop_report.hot_slow(db, [shopx["b"]], end=WEEK[1])
    # 乙店：面 1、粉 10、蛋 0 → 平均 3.67，0.3 倍是 1.1：蛋（0）和面（1）都算滞销
    assert [(s["name"], s["qty"]) for s in got["slow"]] == [("蛋", 0), ("面", 1)]


def test_restock(shopx):
    with SessionLocal() as db:
        stores = [db.get(MerchantStore, shopx["a"]), db.get(MerchantStore, shopx["b"])]
        a, b = shop_report.restock(db, stores, today=date(2025, 3, 10))
    assert b["has_stock"] is False and b["items"] == []
    noodle = next(x for x in a["items"] if x["name"] == "面")
    # 3-8 盘点 20，之后（3-9）卖 9 → 剩 11；最近 7 天（3-3～3-9）甲店面卖了 2+1+6+1+3+9=22 → 日均 3.14
    assert (noodle["stock"], noodle["sold_since"], noodle["left"]) == (20, 9, 11)
    assert noodle["daily"] == round(21 / 7, 1)
    assert noodle["need"] is False  # 11 ≥ 3.0 × 3
    egg = next(x for x in a["items"] if x["name"] == "蛋")
    assert egg["left"] == 100 and egg["need"] is False
    with SessionLocal() as db:
        a = shop_report.restock(db, [db.get(MerchantStore, shopx["a"])], today=date(2025, 3, 12))[0]
    noodle = next(x for x in a["items"] if x["name"] == "面")
    # 3-12 看：最近 7 天（3-5～3-11）卖了 2+6+9=17，日均 2.43；剩 11，够 4.5 天，不用补
    assert noodle["daily"] == round(17 / 7, 1) and noodle["need"] is False
    with SessionLocal() as db:
        db.add(
            ShopStock(
                product_id=db.scalar(
                    select(ShopProduct.id).where(ShopProduct.store_id == shopx["a"], ShopProduct.name == "粉")
                ),
                on_date=date(2025, 3, 9),
                quantity=1,
            )
        )
        db.commit()
        a = shop_report.restock(db, [db.get(MerchantStore, shopx["a"])], today=date(2025, 3, 10))[0]
    rice = a["items"][0]  # 要补的排最前
    # 粉：最近 7 天卖了 1+2=3，日均 0.43；剩 1，不够卖 3 天（1.29）→ 补到够 7 天：ceil(3 − 1) = 2
    assert (rice["name"], rice["need"], rice["suggest"], rice["cover_days"]) == ("粉", True, 2, 2.3)


def test_staffing(shopx):
    with SessionLocal() as db:
        s = shop_report.staffing(db, db.get(MerchantStore, shopx["b"]), today=date(2025, 3, 29))
    assert s["capacity"] == STAFF_CAPACITY["餐饮"]
    # 3-1～3-28 共 20 个工作日：7 点导入的 40 单 × 20 天，加上 3-5 7 点周边好店 1 单 → 平均 40.05 单，
    # 超过 2 人（40 单）→ 3 人；8 点 10 单 → 1 人；营业 6～14 点，没单的时段也要 1 个人
    assert s["weekday"] == [
        {"start": "06:00", "end": "07:00", "staff": 1, "peak": 0.0},
        {"start": "07:00", "end": "08:00", "staff": 3, "peak": round(801 / 20, 1)},
        {"start": "08:00", "end": "14:00", "staff": 1, "peak": 10.0},
    ]
    assert s["weekend"] == [{"start": "06:00", "end": "14:00", "staff": 1, "peak": 0.0}]
    assert "07:00–08:00 3 人" in shop_report.staffing_text(s)


def test_manual_entry(c, shopx):
    h = bearer(shopx["owner"])
    day = cn_today() - timedelta(days=2)
    body = {
        "store_id": shopx["a"],
        "day": str(day),
        "revenue_fen": 52000,
        "orders": 40,
        "items": [
            {"name": "面", "quantity": 30, "amount_fen": 24000, "stock": 50},
            {"name": "新品酸梅汤", "quantity": 10, "amount_fen": 5000},
        ],
    }
    assert c.put("/api/merchant/shop/manual", json=body, headers=h).status_code == 200
    got = c.get(f"/api/merchant/shop/manual?store_id={shopx['a']}&day={day}", headers=h).json()
    assert (got["revenue_fen"], got["orders"]) == (52000, 40)
    assert {x["name"]: (x["quantity"], x["stock"]) for x in got["items"]} == {"面": (30, 50), "新品酸梅汤": (10, None)}
    # 再录一次覆盖，不重复算
    body["revenue_fen"], body["items"] = 60000, body["items"][:1]
    c.put("/api/merchant/shop/manual", json=body, headers=h)
    r = c.get(f"/api/merchant/shop/report?day={day}&store_id={shopx['a']}", headers=h).json()
    assert r["pos"] == {"revenue_fen": 60000, "orders": 40}
    periods = c.get(f"/api/merchant/shop/periods?store_id={shopx['a']}", headers=h).json()
    assert [p["source"] for p in periods if p["start"] == str(day)] == ["手工录入"]
    with SessionLocal() as db:
        assert db.scalar(select(ShopProduct).where(ShopProduct.name == "新品酸梅汤")) is not None  # 没有的商品新建
    bad = [
        ({"day": str(cn_today() + timedelta(days=1))}, "还没到"),
        ({"day": str(cn_today() - timedelta(days=40))}, "最多补录 31 天"),
        ({"revenue_fen": -1}, "营业额"),
        ({"items": [{"name": "面", "quantity": 1, "amount_fen": 1}] * 2}, "录了两遍"),
        ({"items": [{"name": " ", "quantity": 1, "amount_fen": 1}]}, "不能空着"),
        ({"items": [{"name": "面", "quantity": -1, "amount_fen": 1}]}, "负数"),
    ]
    for change, word in bad:
        r = c.put("/api/merchant/shop/manual", json={**body, **change}, headers=h)
        assert r.status_code == 400 and word in r.json()["detail"], (change, r.json())
    other = {**body, "store_id": 1}
    assert c.put("/api/merchant/shop/manual", json=other, headers=h).status_code == 404


def test_push(c, shopx):
    """8 点推送（B3-55）：每天推昨天的日报；周一加上周周报；1 号加上月月报；推过的不重推。"""
    monday = date(2025, 3, 10)
    first = date(2025, 4, 1)
    with SessionLocal() as db:
        m = db.get(Merchant, shopx["merchant"])
        made = shop_report.push_merchant(db, m, monday)
        assert [(r.kind, r.start_date) for r in made] == [("day", date(2025, 3, 9)), ("week", WEEK[0])]
        assert shop_report.push_merchant(db, m, monday) == []
        made = shop_report.push_merchant(db, m, first)
        assert [(r.kind, r.start_date) for r in made] == [("day", date(2025, 3, 31)), ("month", date(2025, 3, 1))]
        db.commit()
        # 每推一份给店长（不给店员）发一条短信，走 A 的消息通知；服务商签约前只记录不发
        sms = list(
            db.scalars(
                select(NotifyMessage).where(
                    NotifyMessage.biz == "shop", NotifyMessage.phone.in_(["13800009901", "13800009902"])
                )
            )
        )
        assert [x.phone for x in sms] == ["13800009901"] * 4
        assert all(x.channel == "sms" and x.result == "logged" for x in sms)
        week_sms = next(x for x in sms if x.title.endswith("周报"))
        assert week_sms.body.startswith("测试面馆3月3日–9日周报：营业额 ") and week_sms.body.endswith(
            "详细的在商户端「经营报告」。"
        )
    assert shop_report.due_reports(date(2025, 3, 12)) == [("day", date(2025, 3, 11))]
    h = bearer(shopx["owner"])
    got = c.get("/api/merchant/shop/reports", headers=h).json()
    assert got["unread"] == 4 and {x["kind"] for x in got["items"]} == {"day", "week", "month"}
    week = next(x for x in got["items"] if x["kind"] == "week")
    assert week["text"].startswith("【测试面馆 · 3月3日–9日周报】")
    assert c.post(f"/api/merchant/shop/reports/{week['id']}/read", headers=h).json()["read"] is True
    assert c.get("/api/merchant/shop/reports", headers=h).json()["unread"] == 3
    other = c.post(f"/api/merchant/shop/reports/{week['id']}/read", headers=bearer(1))
    assert other.status_code == 404  # 别家商户的店长


def test_push_job():
    """8 点推送挂在 A 的定时任务上（北京时间 08:00，停机错过了开机补跑）；跑一次给演示商户推昨天的日报。"""
    job = jobs.JOBS["shop.push_reports"]
    assert job.at == "08:00"
    utc = datetime(2026, 11, 10, 23, 30, tzinfo=UTC).replace(tzinfo=None)  # 库里的 UTC 时间：北京 11 日 7:30
    assert job.next_after(utc) == utc + timedelta(minutes=30)
    assert shop_report.push_due(datetime(2026, 11, 11, 7, 59, tzinfo=CN)) is False
    assert shop_report.push_due(datetime(2026, 11, 11, 8, 0, tzinfo=CN)) is True
    run = jobs.run("shop.push_reports")
    assert run.ok, run.result
    with SessionLocal() as db:
        yesterday = cn_today() - timedelta(days=1)
        assert db.scalar(select(ShopReport.id).where(ShopReport.kind == "day", ShopReport.start_date == yesterday))
    assert jobs.run("shop.push_reports").count == 0  # 推过的不重推


def _independent(db, store_ids: list[int], day: date) -> tuple[int, int]:
    """不经 shop_report，直接按表加总：好店（不算取消）+ 当天单日的收银数据。"""
    revenue = orders = 0
    for o in db.scalars(select(ShopOrder).where(ShopOrder.store_id.in_(store_ids), ShopOrder.day == day)):
        if o.status != "cancelled":
            revenue += sum(x.price_fen * x.quantity for x in o.items) - o.discount_fen  # 券由商户出，按实收算（D-219）
            orders += 1
    for p in db.scalars(
        select(ShopSalesPeriod).where(
            ShopSalesPeriod.store_id.in_(store_ids), ShopSalesPeriod.start_date == day, ShopSalesPeriod.end_date == day
        )
    ):
        revenue += p.revenue_fen if p.revenue_fen is not None else sum(s.amount_fen for s in p.sales)
        orders += p.orders or 0
    return revenue, orders


def test_seeded_merchants_daily(c):
    """演示库里已通过的 5 家商户：昨天的日报和直接按表加总的一致，都有补货建议（B3-53、B4-47 的完成标准）。"""
    yesterday = cn_today() - timedelta(days=1)
    with SessionLocal() as db:
        demo = {name for name, _, status, *_ in MERCHANTS if status == "approved"}  # 别的测试也会建商户，只看演示的
        merchants = [m for m in db.scalars(select(Merchant).order_by(Merchant.id)) if m.name in demo]
        assert len(merchants) == 5
        owners = {
            m.id: db.scalar(
                select(MerchantUser.id).where(MerchantUser.merchant_id == m.id, MerchantUser.role == "owner")
            )
            for m in merchants
        }
        expected = {m.id: _independent(db, [s.id for s in m.stores], yesterday) for m in merchants}
    for m in merchants:
        h = bearer(owners[m.id])
        r = c.get("/api/merchant/shop/report", headers=h).json()
        assert r["start"] == str(yesterday)
        assert (r["revenue_fen"], r["orders"]) == expected[m.id], m.name
        assert r["revenue_fen"] > 0 and len(r["top"]) == min(5, len(r["top"])) and r["top"]
        restock = c.get("/api/merchant/shop/analysis/restock", headers=h).json()
        assert any(x["need"] for s in restock for x in s["items"]), f"{m.name} 没有补货建议"
        staffing = c.get("/api/merchant/shop/analysis/staffing", headers=h).json()
        assert all(s["weekday"] for s in staffing), m.name
        products = c.get("/api/merchant/shop/analysis/products", headers=h).json()
        assert products["hot"], m.name


def test_chat_needs_token(c, shopx):
    r = c.post("/api/merchant/shop/chat", json={"text": "昨天卖了多少"}, headers=bearer(shopx["clerk"]))
    assert r.status_code == 503  # 测试环境没配 SHOP_MANAGER_TOKEN、DEEPSEEK_API_KEY
