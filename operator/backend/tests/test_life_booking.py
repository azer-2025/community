"""居民端生活助手（D-216）：预约时段不超约、先付款后派单、状态机、服务商端接单完工与通知、验收评价、取消退款、
分润记录和分润单对得上、物业看订单与处理投诉、评分排序。一条用例对一个计划编号，名字里写着编号。"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app import booking, fulfil, rules
from app.config import OPEN_TOKEN
from app.db import SessionLocal
from app.models import OrderSplit, ProfitBill, ProfitLine, Provider, ProviderNotice, ServiceOrder
from app.timeutil import CN, cn_at, utcnow

HUB = {"Authorization": f"Bearer {OPEN_TOKEN}"}
COMMUNITY = "澍园小区"
_rid = iter(range(95000, 96000))


def _available(client, category: str | None = None) -> dict:
    items = client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=HUB).json()["items"]
    return next(i for i in items if i["available"] and (category is None or i["category"] == category))


def _slot(days: int, hour: int) -> str:
    """几天后北京时间某个整点（UTC，带 Z）"""
    d = (utcnow() + CN).date() + timedelta(days=days)
    return cn_at(d.year, d.month, d.day, hour).isoformat() + "Z"


def _order(client, service: str, at: str, rid: int | None = None, expect: int = 201) -> dict:
    rid = rid or next(_rid)
    body = {
        "community": COMMUNITY,
        "service": service,
        "resident_id": rid,
        "resident": "曾桂英",
        "address": "1栋1单元0101",
        "appointment_at": at,
        "pay_first": True,
    }
    r = client.post("/api/open/orders", headers=HUB, json=body)
    assert r.status_code == expect, r.text
    return {**r.json(), "rid": rid} if expect == 201 else r.json()


def _pay(client, o: dict, amount: float | None = None, pay_no: str | None = None, expect: int = 200) -> dict:
    body = {"resident_id": o["rid"], "pay_no": pay_no or f"P{o['no']}", "amount": amount or o["pay_info"]["to_pay"]}
    r = client.post(f"/api/open/orders/{o['no']}/paid", headers=HUB, json=body)
    assert r.status_code == expect, r.text
    return r.json()


def _get(client, o: dict) -> dict:
    return client.get(f"/api/open/orders/{o['no']}", params={"resident_id": o["rid"]}, headers=HUB).json()


def _partner(client, provider_id: int) -> dict:
    with SessionLocal() as db:
        phone = db.get(Provider, provider_id).phone
    code = client.post("/api/partner/code", json={"phone": phone}).json()
    assert code["sms"] == "logged" and code["demo_code"]  # 短信只记录，演示环境把验证码给页面
    r = client.post("/api/partner/login", json={"phone": phone, "code": code["demo_code"]})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _provider_of(no: str) -> int | None:
    with SessionLocal() as db:
        return db.scalar(select(ServiceOrder.provider_id).where(ServiceOrder.no == no))


def _assign_if_needed(client, operator, no: str) -> int:
    """自动派单没派出去（服务商满了）时运营人工指派，返回服务商编号"""
    if pid := _provider_of(no):
        return pid
    row = next(x for x in client.get("/api/service/orders", headers=operator).json() if x["no"] == no)
    detail = client.get(f"/api/service/orders/{row['id']}", headers=operator).json()
    cand = next(c for c in detail["candidates"] if not c["block"])
    assert client.post(f"/api/service/orders/{row['id']}/assign", json={"provider_id": cand["id"]}, headers=operator)
    return cand["id"]


# ---------------- B3-39 预约时段 ----------------


def test_b3_39_slots_never_overbook(client):
    svc = _available(client, "家政保洁")
    day = (utcnow() + CN).date() + timedelta(days=6)
    rows = client.get(
        "/api/open/slots",
        params={"community": COMMUNITY, "service": svc["service"], "day": day.isoformat()},
        headers=HUB,
    ).json()["slots"]
    assert [x["hour"] for x in rows] == list(range(rules.SLOT_HOURS[0], rules.SLOT_HOURS[1] + 1))
    ten = next(x for x in rows if x["hour"] == 10)
    assert ten["ok"] and ten["left"] == ten["capacity"] > 0
    at = _slot(6, 10)
    for _ in range(ten["left"]):
        _order(client, svc["service"], at)
    r = _order(client, svc["service"], at, expect=400)
    assert "约满了" in r["detail"]
    rows = client.get(
        "/api/open/slots",
        params={"community": COMMUNITY, "service": svc["service"], "day": day.isoformat()},
        headers=HUB,
    ).json()["slots"]
    assert next(x for x in rows if x["hour"] == 10)["left"] == 0
    # 长单（3 小时）跨过 10 点那个时段，9 点开始的也约不了
    long = next(n for n, (c, _, m) in rules.SERVICES.items() if c == "家政保洁" and m >= 120)
    assert "约满了" in _order(client, long, _slot(6, 9), expect=400)["detail"]
    # 不是整点、不在营业时间
    assert "整点" in _order(client, svc["service"], _slot(6, 10).replace(":00:00", ":30:00"), expect=400)["detail"]
    assert "整点" in _order(client, svc["service"], _slot(6, 22), expect=400)["detail"]
    week = client.get("/api/open/slots", params={"community": COMMUNITY, "service": svc["service"]}, headers=HUB).json()
    assert len(week["days"]) == 8 and all(d["open"] >= 0 for d in week["days"])


# ---------------- B3-40 下单与支付 ----------------


def test_b3_40_pay_first_then_dispatch(client):
    svc = _available(client)
    o = _order(client, svc["service"], _slot(2, 15))
    assert o["status"] == "unpaid" and o["resident_status"] == "待付款" and o["actions"] == ["cancel"]
    assert o["pay_info"]["to_pay"] == o["pay"] and o["pay_info"]["paid"] == 0
    assert _provider_of(o["no"]) is None  # 没付款不派单
    assert "金额对不上" in _pay(client, o, amount=0.01, expect=400)["detail"]
    paid = _pay(client, o)
    assert paid["status"] in ("dispatched", "created") and paid["pay_info"]["paid_at"]
    assert any(s["text"] == "已付款" and s["at"] for s in paid["steps"])
    # 同一张支付单重复回调只记一次；换一张支付单再付拒收
    assert _pay(client, o)["pay_info"]["paid"] == o["pay_info"]["to_pay"]
    assert "另一张支付单" in _pay(client, o, pay_no="P-OTHER", expect=400)["detail"]


def test_b3_40_unpaid_expires_and_late_payment_refunds(client):
    svc = _available(client)
    o = _order(client, svc["service"], _slot(3, 11))
    with SessionLocal() as db:
        row = db.scalar(select(ServiceOrder).where(ServiceOrder.no == o["no"]))
        assert booking.tick(db, utcnow() + timedelta(minutes=rules.UNPAID_KEEP_MINUTES + 1)) >= 1
        assert row.status == "cancelled" and "超时未付款" in row.cancel_reason
        db.commit()
    late = _pay(client, o)  # 居民在期限前打开了付款页、晚付了：钱照收，全额应退
    assert late["status"] == "cancelled" and late["pay_info"]["refund_due"] == o["pay_info"]["to_pay"]


# ---------------- B3-41 订单状态机 ----------------


def test_b3_41_status_machine_rules():
    assert set(rules.RESIDENT_STATUS) == set(rules.ORDER_STATUS)
    assert set(rules.ORDER_FLOW) == set(rules.ORDER_STATUS)
    assert list(dict.fromkeys(rules.RESIDENT_STATUS.values())) == [
        "待付款",
        "待接单",
        "已接单",
        "上门中",
        "已完成",
        "已取消",
    ]
    for src, dsts in rules.ORDER_FLOW.items():
        assert set(dsts) <= set(rules.ORDER_STATUS), src
    assert rules.ORDER_FLOW["closed"] == rules.ORDER_FLOW["cancelled"] == ()
    assert set(rules.CANCELLABLE) == {s for s, d in rules.ORDER_FLOW.items() if "cancelled" in d}


def test_b3_41_flow_functions_follow_table(client, operator):
    """真走一遍：每一步前后的状态都在 ORDER_FLOW 里；不允许的操作拦住"""
    svc = _available(client)
    o = _order(client, svc["service"], _slot(2, 16))
    seen = ["unpaid", "created"]  # 付款时先回到待派单，再当场自动派单
    seen.append(_pay(client, o)["status"])
    pid = _assign_if_needed(client, operator, o["no"])
    with SessionLocal() as db:
        row = db.scalar(select(ServiceOrder).where(ServiceOrder.no == o["no"]))
        if row.status == "created":
            fulfil.assign(db, row, pid, "测试", utcnow())
        seen.append(row.status)
        with pytest.raises(fulfil.FlowError):
            fulfil.finish(db, row, utcnow())  # 没上门不能完工
        for step in (fulfil.accept, fulfil.arrive, fulfil.finish):
            step(db, row, utcnow())
            seen.append(row.status)
        with pytest.raises(fulfil.FlowError):
            fulfil.cancel(db, row, "不要了", "居民", utcnow())  # 上门以后不能取消
        fulfil.check(db, row, True, "", utcnow())
        seen.append(row.status)
        fulfil.rate(db, row, 5, "", utcnow())
        seen.append(row.status)
        db.commit()
    seen = [s for i, s in enumerate(seen) if i == 0 or s != seen[i - 1]]
    for a, b in zip(seen, seen[1:], strict=False):
        assert b in rules.ORDER_FLOW[a], (a, b)
    assert seen[-1] == "closed"


# ---------------- B4-31 接单通知 + B3-43 服务商端 + B4-32 完工评价 ----------------


def test_b4_31_b3_43_b4_32_partner_flow(client, operator):
    svc = _available(client)
    o = _order(client, svc["service"], _slot(2, 17))
    _pay(client, o)
    pid = _assign_if_needed(client, operator, o["no"])
    with SessionLocal() as db:
        notes = db.scalars(select(ProviderNotice).where(ProviderNotice.provider_id == pid)).all()
        new = [n for n in notes if n.kind == "new" and n.body.startswith(o["service"])]
        assert new and new[-1].sms == "logged"  # 新订单推给服务商：站内 + 短信（只记录）
    me = _partner(client, pid)
    assert client.get("/api/partner/me", headers=me).json()["unread"] >= 1
    notices = client.get("/api/partner/notices", headers=me).json()
    assert any(n["order_no"] == o["no"] and n["kind"] == "new" for n in notices["items"])
    assert client.post("/api/partner/notices/read", headers=me).json()["unread"] == 0

    todo = client.get("/api/partner/orders", params={"tab": "new"}, headers=me).json()["items"]
    mine = next(x for x in todo if x["no"] == o["no"])
    assert mine["actions"] == ["accept", "reject"] and "*" in mine["resident"]  # 居民姓名打码
    # 运营账号的令牌进不了服务商端，服务商端令牌也进不了运营后台和开放接口
    assert client.get("/api/partner/me", headers=operator).status_code == 401
    assert client.get("/api/service/orders", headers=me).status_code == 401
    assert client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=me).status_code == 401

    for act, status in (("accept", "accepted"), ("arrive", "serving"), ("finish", "finished")):
        r = client.post(f"/api/partner/orders/{o['no']}/{act}", json={}, headers=me)
        assert r.status_code == 200 and r.json()["status"] == status, r.text
    assert client.post(f"/api/partner/orders/{o['no']}/accept", json={}, headers=me).status_code == 400
    assert _get(client, o)["resident_status"] == "已完成"

    # 居民验收、评价 → 完成，记一行分润
    base = f"/api/open/orders/{o['no']}"
    client.post(f"{base}/check", json={"resident_id": o["rid"], "passed": True}, headers=HUB)
    done = client.post(f"{base}/rate", json={"resident_id": o["rid"], "stars": 5, "reason": "很仔细"}, headers=HUB)
    assert done.json()["status"] == "closed" and done.json()["rating"] == 5
    with SessionLocal() as db:
        s = db.scalar(select(OrderSplit).join(ServiceOrder).where(ServiceOrder.no == o["no"]))
        assert s.kind == "order" and s.provider_id == pid
    # 结算对账（B4-37）：服务商看到这一单的分润
    st = client.get("/api/partner/statement", headers=me).json()
    row = next(x for x in st["items"] if x["order_no"] == o["no"])
    assert row["provider_amount"] == round(row["gross"] * row["rate"], 2)
    assert st["total"]["provider_amount"] == round(sum(x["provider_amount"] for x in st["items"]), 2)

    # 别家服务商看不到这一单
    other = next(
        p
        for p in SessionLocal().scalars(
            select(Provider).where(Provider.id != pid, Provider.stage.in_(("live", "trial")))
        )
        if p.phone
    )
    assert client.get(f"/api/partner/orders/{o['no']}", headers=_partner(client, other.id)).status_code == 404


def test_b3_43_partner_reject_redispatches(client, operator):
    svc = _available(client)
    o = _order(client, svc["service"], _slot(4, 9))
    _pay(client, o)
    pid = _assign_if_needed(client, operator, o["no"])
    me = _partner(client, pid)
    assert client.post(f"/api/partner/orders/{o['no']}/reject", json={}, headers=me).status_code == 400  # 要写原因
    r = client.post(f"/api/partner/orders/{o['no']}/reject", json={"reason": "人手不够"}, headers=me).json()
    assert r["status"] == "rejected" and _provider_of(o["no"]) != pid


def test_b3_43_login_rules(client):
    assert client.post("/api/partner/code", json={"phone": "13000000000"}).status_code == 404
    with SessionLocal() as db:
        p = next(p for p in db.scalars(select(Provider).where(Provider.stage == "live")) if p.phone)
    code = client.post("/api/partner/code", json={"phone": p.phone}).json()["demo_code"]
    wrong = "000000" if code != "000000" else "111111"
    assert client.post("/api/partner/login", json={"phone": p.phone, "code": wrong}).status_code == 400
    assert client.post("/api/partner/login", json={"phone": p.phone, "code": code}).status_code == 200
    assert client.post("/api/partner/login", json={"phone": p.phone, "code": code}).status_code == 400  # 只能用一次


# ---------------- B4-33 取消与退款 ----------------


def test_b4_33_cancel_refund_rules(client, operator):
    svc = _available(client)
    # 服务商接单前取消：全额
    o = _order(client, svc["service"], _slot(5, 9))
    _pay(client, o)
    quote = _get(client, o)["pay_info"]["cancel_refund"]
    assert quote["amount"] == o["pay_info"]["to_pay"] and "全额" in quote["note"]
    r = client.post(
        f"/api/open/orders/{o['no']}/cancel", json={"resident_id": o["rid"], "reason": "不需要了"}, headers=HUB
    ).json()
    assert r["status"] == "cancelled" and r["pay_info"]["refund_due"] == o["pay_info"]["to_pay"]
    # 中台退完回报；不能超过应退
    refunded = f"/api/open/orders/{o['no']}/refunded"
    assert client.post(refunded, json={"resident_id": o["rid"], "amount": 9999}, headers=HUB).status_code == 400
    r = client.post(refunded, json={"resident_id": o["rid"], "amount": o["pay_info"]["to_pay"]}, headers=HUB).json()
    assert r["pay_info"]["refunded"] == o["pay_info"]["to_pay"]

    # 已接单、离上门不到 24 小时：退 80%，扣下的记误工费分润
    at = (datetime.now(UTC) + timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
    at += timedelta(hours=((rules.SLOT_HOURS[0] + 24 - (at + CN).hour) % 24) if not 8 <= (at + CN).hour <= 20 else 0)
    o = _order(client, svc["service"], at.strftime("%Y-%m-%dT%H:%M:%SZ"))
    _pay(client, o)
    pid = _assign_if_needed(client, operator, o["no"])
    with SessionLocal() as db:
        row = db.scalar(select(ServiceOrder).where(ServiceOrder.no == o["no"]))
        if row.status == "created":
            fulfil.assign(db, row, pid, "测试", utcnow())
        fulfil.accept(db, row, utcnow())
        db.commit()
    hours_left = (at.replace(tzinfo=None) - utcnow()).total_seconds() / 3600
    quote = _get(client, o)["pay_info"]["cancel_refund"]
    want = o["pay_info"]["to_pay"] * (rules.CANCEL_LATE_REFUND if hours_left < rules.CANCEL_FREE_HOURS else 1)
    assert quote["amount"] == round(want, 2)
    r = client.post(
        f"/api/open/orders/{o['no']}/cancel", json={"resident_id": o["rid"], "reason": "时间不合适"}, headers=HUB
    ).json()
    assert r["pay_info"]["refund_due"] == quote["amount"]
    if hours_left < rules.CANCEL_FREE_HOURS:
        with SessionLocal() as db:
            fee = db.scalar(select(OrderSplit).join(ServiceOrder).where(ServiceOrder.no == o["no"]))
            assert fee.kind == "cancel_fee" and fee.pay == round(o["pay_info"]["to_pay"] - quote["amount"], 2)
            kinds = [n.kind for n in db.scalars(select(ProviderNotice).where(ProviderNotice.order_id == fee.order_id))]
            assert "cancel" in kinds  # 服务商收到取消通知


def test_b4_33_unaccepted_two_hours_auto_cancel(client):
    svc = _available(client)
    o = _order(client, svc["service"], _slot(5, 14))
    _pay(client, o)
    with SessionLocal() as db:
        row = db.scalar(select(ServiceOrder).where(ServiceOrder.no == o["no"]))
        booking.tick(db, utcnow() + timedelta(minutes=rules.UNACCEPTED_CANCEL_MINUTES + 1))
        assert row.status == "cancelled" and "没有服务商接单" in row.cancel_reason
        assert row.pay.refund_due == row.pay.paid
        db.commit()


# ---------------- B4-35 分润记录 ----------------


def test_b4_35_splits_match_profit_bills():
    """分润记录（逐单）和月度分润单（按月汇总）是同一套比例：服务商分成行 = 当月每单服务商金额之和（只差逐单四舍五入）"""
    with SessionLocal() as db:
        bills = db.scalars(select(ProfitBill).where(ProfitBill.kind == "provider", ProfitBill.orders > 0)).all()
        assert bills
        for b in bills:
            share = next(
                x.amount for x in db.scalars(select(ProfitLine).where(ProfitLine.bill_id == b.id)) if x.kind == "share"
            )
            splits = db.scalars(
                select(OrderSplit).where(
                    OrderSplit.provider_id == b.provider_id, OrderSplit.period == b.period, OrderSplit.kind == "order"
                )
            ).all()
            assert len(splits) == b.orders
            assert abs(sum(s.provider_amount for s in splits) - share) <= 0.005 * len(splits) + 0.01
            for s in splits:
                assert abs(s.provider_amount + s.property_amount + s.platform_amount - s.pay) < 0.011


def test_b4_35_property_split_table(client):
    r = client.get("/api/open/property/splits", params={"community": COMMUNITY}, headers=HUB).json()
    assert r["count"] == len(r["items"]) > 0
    assert r["total"]["property_amount"] == round(sum(x["property_amount"] for x in r["items"]), 2)
    assert all(x["property_amount"] == round(x["gross"] * rules.PROPERTY_RATE, 2) for x in r["items"])


# ---------------- B4-36 物业看订单 / B5-41 投诉转物业 ----------------


def test_b4_36_property_orders(client):
    r = client.get("/api/open/property/orders", params={"community": COMMUNITY}, headers=HUB).json()
    assert r["statuses"][0] == "待付款" and sum(r["counts"].values()) >= len(r["items"]) > 0
    done = client.get(
        "/api/open/property/orders", params={"community": COMMUNITY, "status": "已完成"}, headers=HUB
    ).json()["items"]
    assert done and all(x["resident_status"] == "已完成" for x in done)
    app = client.get("/api/open/property/orders", params={"community": COMMUNITY, "app_only": True}, headers=HUB).json()
    no = app["items"][0]["no"]
    detail = client.get(f"/api/open/property/orders/{no}", params={"community": COMMUNITY}, headers=HUB).json()
    assert detail["from_app"] and detail["events"]
    assert (
        client.get(
            "/api/open/property/orders", params={"community": COMMUNITY, "status": "乱写"}, headers=HUB
        ).status_code
        == 400
    )


def test_b5_41_complaint_routed_to_property(client, operator):
    """居民投诉 → 客服分派给物业 → 物业在物业后台写处理结果 → 工单进待回访（不再只能模拟回单）"""
    with SessionLocal() as db:
        from app.models import Community

        cid = db.scalar(select(Community.id).where(Community.name == COMMUNITY))
    t = client.post(
        "/api/care/tickets",
        json={
            "channel": "app",
            "type": "物业问题",
            "community_id": cid,
            "resident": "曾桂英",
            "phone": "13800001111",
            "content": "保洁师傅说小区门禁不让进，物业能不能给登记一下",
        },
        headers=operator,
    ).json()
    assert (
        client.post(f"/api/care/tickets/{t['id']}/route", json={"target": "property"}, headers=operator).status_code
        == 200
    )
    todo = client.get("/api/open/property/tickets", params={"community": COMMUNITY}, headers=HUB).json()
    mine = next(x for x in todo["items"] if x["id"] == t["id"])
    assert mine["can_reply"] and todo["todo"] >= 1 and todo["items"][0]["can_reply"]
    url = f"/api/open/property/tickets/{t['id']}/reply"
    bad = client.post(url, json={"community": "别的小区", "result": "x", "staff": "张"}, headers=HUB)
    assert bad.status_code == 404
    r = client.post(
        url, json={"community": COMMUNITY, "result": "已给服务商登记门禁临时卡", "staff": "张敏"}, headers=HUB
    )
    assert r.status_code == 200 and r.json()["status"] == "visit"
    assert any(e["actor"] == "物业 张敏（物业后台）" for e in r.json()["events"])
    assert (
        client.post(url, json={"community": COMMUNITY, "result": "再回一次", "staff": "张敏"}, headers=HUB).status_code
        == 400
    )


# ---------------- B5-40 评分排序 / B3-38 比价 ----------------


def test_b5_40_rating_sort_and_rerate(client):
    items = client.get("/api/open/catalog", params={"community": COMMUNITY, "sort": "rating"}, headers=HUB).json()[
        "items"
    ]
    on = [i for i in items if i["available"]]
    assert [i["rating"] for i in on] == sorted((i["rating"] for i in on), reverse=True)
    assert items.index(on[-1]) < min(items.index(i) for i in items if not i["available"])
    cheap = client.get("/api/open/catalog", params={"community": COMMUNITY, "sort": "price_asc"}, headers=HUB).json()
    pays = [(i["offer"] or {}).get("pay", i["price"]) for i in cheap["items"] if i["available"]]
    assert pays == sorted(pays)
    assert client.get("/api/open/catalog", params={"community": COMMUNITY, "sort": "x"}, headers=HUB).status_code == 400
    # 评分 = 近 90 天居民打分平均：差评多了分数掉下来
    with SessionLocal() as db:
        p = db.scalars(select(Provider).where(Provider.stage == "live")).first()
        before = p.rating
        now = utcnow()
        for o in db.scalars(
            select(ServiceOrder).where(ServiceOrder.provider_id == p.id, ServiceOrder.rating.is_not(None))
        ):
            o.rating, o.closed_at = 1, now - timedelta(days=1)
        booking.rerate(db, p, now)
        assert p.rating == 1.0 < before
        db.rollback()


def test_b3_38_compare_page(client):
    svc = _available(client, "家电维修")
    r = client.get("/api/open/compare", params={"community": COMMUNITY, "category": "家电维修"}, headers=HUB).json()
    names = [s["service"] for s in r["services"]]
    assert svc["service"] in names and all(rules.SERVICES[n][0] == "家电维修" for n in names)
    assert all(s["per_hour"] == round(s["pay"] / s["minutes"] * 60, 1) for s in r["services"])
    provs = r["providers"]
    assert provs and [p["rating"] for p in provs] == sorted((p["rating"] for p in provs), reverse=True)
    assert all("grade" not in p for p in provs)  # 运营口径（SLA 等级）不给居民看
    assert all(rv["who"].endswith("**") for p in provs for rv in p["reviews"])
    assert (
        client.get("/api/open/compare", params={"community": COMMUNITY, "category": "乱写"}, headers=HUB).status_code
        == 404
    )


def test_concurrent_ticks_rate_once():
    """一个页面同时发几个请求，各自先跑 run_tick：到点自动评价的单只评一次、只记一条分润，不报错。"""
    import threading
    from concurrent.futures import ThreadPoolExecutor
    from datetime import timedelta

    from sqlalchemy import func, select

    from app.db import SessionLocal
    from app.models import OrderSplit, ServiceOrder
    from app.routers.service import run_tick
    from app.timeutil import utcnow

    with SessionLocal() as db:
        o = db.scalar(select(ServiceOrder).where(ServiceOrder.status == "checked"))
        assert o, "演示数据里要有一张待评价的单"
        o.deadline_at = utcnow() - timedelta(minutes=1)
        oid = o.id
        db.commit()
    start = threading.Barrier(4)

    def one():
        start.wait()
        with SessionLocal() as db:
            run_tick(db)

    with ThreadPoolExecutor(4) as pool:
        for f in [pool.submit(one) for _ in range(4)]:
            f.result()  # 哪个线程报错，这里原样抛出
    with SessionLocal() as db:
        assert db.get(ServiceOrder, oid).status == "closed"
        assert db.scalar(select(func.count()).select_from(OrderSplit).where(OrderSplit.order_id == oid)) == 1
