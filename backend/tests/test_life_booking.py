"""生活助手下单付款、同步、退款、物业后台、MCP 内部接口（D-230）。名字里写着计划编号。

运营端用一个有状态的假运营端（httpx.MockTransport）：下单出待付款的单、收到 paid 才「派单」、取消时按规则给应退金额、
记下中台回报的已退金额。运营端那头的规则本身（时段、退款比例、状态机）由 operator/backend/tests/test_life_booking.py 测，
两个服务一起真走一遍见 D-230「怎么验证」。
"""

import json
from datetime import datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from ledger_kit import assert_purchase, purchase_entries
from sqlalchemy import select

from app.config import OPERATOR_COMMUNITY, SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.life import LifeOrder
from app.models.payments import PayOrder, PayRefund
from app.models.staff import Staff
from app.security import create_resident_token, create_token
from app.services import jobs, notify, operator
from app.timeutil import CN, utcnow

PRICE = 150.0


class FakeOperator:
    """只做中台要用到的那几步，规则照运营端：接单前取消全退、接单后不到 24 小时退 80%"""

    def __init__(self):
        self.orders: dict[str, dict] = {}
        self.sent: list[httpx.Request] = []

    def order(self, no: str) -> dict:
        return self.orders[no]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.sent.append(request)
        path, method = request.url.path.removeprefix("/api/open"), request.method
        body = json.loads(request.content) if request.content else {}
        if path == "/catalog":
            items = [
                {"service": "日常保洁 3 小时", "category": "家政保洁", "price": PRICE, "unit": "次", "minutes": 180,
                 "available": True, "providers": [{"name": "安家家政", "rating": 4.8}], "rating": 4.8,
                 "offer": {"off": 15.0, "note": "金卡会员 9 折", "label": "金卡会员 9 折", "pay": 135.0}},
                {"service": "开锁上门", "category": "开锁换锁", "price": 60, "unit": "次", "minutes": 30,
                 "available": False, "providers": [], "rating": None, "offer": None},
            ]  # fmt: skip
            return httpx.Response(
                200, json={"community": OPERATOR_COMMUNITY, "categories": ["家政保洁", "开锁换锁"], "items": items}
            )
        if path == "/slots":
            day = request.url.params.get("day")
            slots = [{"hour": h, "at": f"{day}T{h - 8:02d}:00:00Z", "capacity": 3, "left": 0 if h == 9 else 2,
                      "ok": h != 9, "reason": ""} for h in range(8, 21)]  # fmt: skip
            return httpx.Response(200, json={"day": day, "slots": slots})
        if path == "/compare":
            return httpx.Response(
                200, json={"category": request.url.params["category"], "services": [], "providers": []}
            )
        if path == "/orders" and method == "POST":
            no = f"DD{len(self.orders) + 1:05d}"
            o = {"no": no, "service": body["service"], "status": "unpaid", "provider": None, "cancel_reason": "",
                 "resident_id": body["resident_id"], "pay": 135.0,
                 "pay_info": {"to_pay": 135.0, "paid": 0, "refund_due": 0, "refund_note": "", "refunded": 0}}  # fmt: skip
            self.orders[no] = o
            return httpx.Response(201, json=o)
        if path.startswith("/orders/"):
            no, _, act = path.removeprefix("/orders/").partition("/")
            o = self.orders.get(no)
            rid = body.get("resident_id") or int(request.url.params.get("resident_id", 0))
            if not o or o["resident_id"] != rid:
                return httpx.Response(404, json={"detail": "没有这个订单"})
            if act == "paid":
                if body["amount"] != o["pay_info"]["to_pay"]:
                    return httpx.Response(400, json={"detail": "付款金额对不上"})
                o["status"], o["pay_info"]["paid"] = "dispatched", body["amount"]
            elif act == "cancel":
                late = o["status"] == "accepted"
                o["status"], o["cancel_reason"] = "cancelled", body["reason"]
                o["pay_info"]["refund_due"] = round(o["pay_info"]["paid"] * (0.8 if late else 1), 2)
                o["pay_info"]["refund_note"] = "退 80%" if late else "全额退款"
            elif act == "refunded":
                o["pay_info"]["refunded"] = body["amount"]
            return httpx.Response(200, json=o)
        if path == "/property/tickets/7/reply":
            return httpx.Response(200, json={"id": 7, "status": "visit", "staff": body["staff"]})
        if path.startswith("/property/"):
            return httpx.Response(200, json={"path": path, "params": dict(request.url.params)})
        return httpx.Response(404, json={"detail": "假运营端没有这个接口"})


@pytest.fixture(scope="module")
def op():
    """整个文件共用一个假运营端：定时同步会把前面用例下的单也同步一遍，它们都得认得"""
    fake = FakeOperator()
    operator.TRANSPORT = httpx.MockTransport(fake)
    yield fake
    operator.TRANSPORT = None


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def me(c) -> Resident:
    with SessionLocal() as db:
        b = Building(name="生活测试楼")
        db.add(b)
        db.flush()
        h = House(building=b, unit="1", room="0301")
        db.add(h)
        db.flush()
        r = Resident(house=h, name="生活业主", phone="19944440001", relation="业主", activated=True)
        db.add(r)
        db.commit()
        db.refresh(r)
        r.house.label  # noqa: B018
        db.expunge_all()
        return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def at(days: int = 1, hour: int = 10) -> str:
    d = datetime.now(CN).date() + timedelta(days=days)
    return datetime(d.year, d.month, d.day, hour, tzinfo=CN).isoformat()


def book(c, me, op) -> dict:
    r = c.post("/api/life/orders", json={"service": "日常保洁 3 小时", "appointment_at": at()}, headers=auth(me))
    assert r.status_code == 201, r.text
    return r.json()


def pay(c, me, data) -> dict:
    r = c.post(data["pay"]["prepay"]["mock_pay"], headers=auth(me))
    assert r.status_code == 200, r.text
    return r.json()


# ---- B3-40 下单与支付 ----


def test_b3_40_book_then_pay_then_dispatch(c, me, op):
    data = book(c, me, op)
    o, p = data["order"], data["pay"]
    sent = json.loads(op.sent[-1].content)
    assert sent["pay_first"] is True and sent["resident_id"] == me.id and sent["phone"] == "199****0001"
    # 支付单金额是运营端算好的实付（会员 9 折后），挂在业务类型 life 上
    assert p["amount_fen"] == 13500 and p["biz"] == "life" and p["status"] == "unpaid"
    assert o["status"] == "unpaid" and o["payment"]["no"] == p["no"]
    assert not purchase_entries(c, auth(me), p["no"])
    assert c.get(f"/api/life/orders/{o['no']}/pay", headers=auth(me)).json()["no"] == p["no"]
    paid = pay(c, me, data)
    assert paid["status"] == "paid"
    entry = assert_purchase(c, auth(me), p["no"], biz="life", paid_fen=13500)
    detail = c.get(f"/api/ledger/entries/{entry['id']}", headers=auth(me)).json()
    assert detail["payment"]["order_path"] == f"/s/life/orders/{o['no']}"
    assert op.order(o["no"])["status"] == "dispatched"  # 钱收到了才告诉运营端派单
    call = json.loads(next(r for r in reversed(op.sent) if r.url.path.endswith("/paid")).content)
    assert call == {"resident_id": me.id, "pay_no": p["no"], "amount": 135.0}
    assert c.get(f"/api/life/orders/{o['no']}/pay", headers=auth(me)).status_code == 409


def test_b3_40_operator_down_payment_not_recorded(c, me, op, monkeypatch):
    """运营端连不上：这笔回调整笔不记（渠道会重试），居民看到明确的 502"""
    data = book(c, me, op)

    def down(request):
        raise httpx.ConnectError("连接被拒绝", request=request)

    monkeypatch.setattr(operator, "TRANSPORT", httpx.MockTransport(down))
    r = c.post(data["pay"]["prepay"]["mock_pay"], headers=auth(me))
    assert r.status_code == 502 and "运营平台连不上" in r.json()["detail"]
    assert not purchase_entries(c, auth(me), data["pay"]["no"])
    with SessionLocal() as db:
        assert db.scalar(select(PayOrder).where(PayOrder.no == data["pay"]["no"])).status == "unpaid"


# ---- B4-31（居民这一侧的进度通知）、B4-32 完工评价、B4-33 取消退款 ----


def test_b4_33_cancel_refunds_through_payments(c, me, op):
    data = book(c, me, op)
    pay(c, me, data)
    no = data["order"]["no"]
    r = c.post(f"/api/life/orders/{no}/cancel", json={"reason": "不需要了"}, headers=auth(me)).json()
    assert r["status"] == "cancelled" and r["payment"]["refunded_fen"] == 13500 and r["payment"]["status"] == "refunded"
    assert op.order(no)["pay_info"]["refunded"] == 135.0  # 退完回报运营端
    assert_purchase(c, auth(me), data["pay"]["no"], biz="life", paid_fen=13500, refunded_fen=13500)
    with SessionLocal() as db:
        lo = db.scalar(select(LifeOrder).where(LifeOrder.no == no))
        assert lo.done and lo.refunded_fen == 13500
        titles = [m.title for m in notify.sent_to(db, "life", resident_id=me.id)]
    assert "订单已取消" in titles and "退款到账" in titles
    # 再同步一次不会重复退
    c.get(f"/api/life/orders/{no}", headers=auth(me))
    with SessionLocal() as db:
        assert db.scalar(select(PayOrder).where(PayOrder.no == data["pay"]["no"])).refunded_fen == 13500


def test_b4_33_late_cancel_partial_refund(c, me, op):
    data = book(c, me, op)
    pay(c, me, data)
    no = data["order"]["no"]
    op.order(no)["status"] = "accepted"
    r = c.post(f"/api/life/orders/{no}/cancel", json={"reason": "时间不合适"}, headers=auth(me)).json()
    assert r["payment"]["refunded_fen"] == 10800 and r["payment"]["status"] == "paid"  # 部分退款仍算已支付
    # 模拟支付侧已退、业务侧还没保存本地进度，重新同步时应补齐进度。
    with SessionLocal() as db:
        local = db.scalar(select(LifeOrder).where(LifeOrder.no == no))
        local.refunded_fen, local.done = 0, False
        db.commit()
    op.order(no)["pay_info"]["refunded"] = 0
    assert c.get(f"/api/life/orders/{no}", headers=auth(me)).status_code == 200
    assert op.order(no)["pay_info"]["refunded"] == 108.0
    assert_purchase(c, auth(me), data["pay"]["no"], biz="life", paid_fen=13500, refunded_fen=10800)
    with SessionLocal() as db:
        pay_order = db.scalar(select(PayOrder).where(PayOrder.no == data["pay"]["no"]))
        assert list(db.scalars(select(PayRefund.amount_fen).where(PayRefund.order_id == pay_order.id))) == [10800]


def test_b4_32_sync_job_notifies_progress(c, me, op):
    """服务商在服务商端接单、上门、完工：定时同步把状态带回中台，每一步给居民发站内信；完成后不再同步"""
    data = book(c, me, op)
    pay(c, me, data)
    no = data["order"]["no"]
    for status in ("accepted", "serving", "finished"):
        op.order(no).update(status=status, provider="安家家政")
        jobs.run("life.sync", utcnow())
    with SessionLocal() as db:
        msgs = [m for m in notify.sent_to(db, "life", resident_id=me.id) if m.link.endswith(no)]
    assert [m.title for m in msgs] == ["服务商接单了", "师傅上门了", "服务做完了，请验收"]
    assert "安家家政" in msgs[0].body
    op.order(no)["status"] = "closed"
    r = c.post(f"/api/life/orders/{no}/rate", json={"stars": 5, "reason": "好"}, headers=auth(me))
    assert r.status_code == 200
    with SessionLocal() as db:
        assert db.scalar(select(LifeOrder).where(LifeOrder.no == no)).done


def test_orders_scoped_to_token(c, me, op):
    data = book(c, me, op)
    with SessionLocal() as db:
        other = db.scalars(select(Resident).where(Resident.activated, Resident.id != me.id)).first()
    assert c.get(f"/api/life/orders/{data['order']['no']}/pay", headers=auth(other)).status_code == 404
    assert c.get(f"/api/life/orders/{data['order']['no']}", headers=auth(other)).status_code == 404


# ---- B3-38 比价、B3-39 时段、B5-40 评分排序：转调运营端 ----


def test_b3_38_b3_39_b5_40_pass_through(c, me, op):
    c.get("/api/life/services", params={"sort": "rating"}, headers=auth(me))
    assert op.sent[-1].url.params["sort"] == "rating" and op.sent[-1].url.params["resident_id"] == str(me.id)
    c.get("/api/life/compare", params={"category": "家政保洁"}, headers=auth(me))
    assert op.sent[-1].url.path == "/api/open/compare" and op.sent[-1].url.params["community"] == OPERATOR_COMMUNITY
    r = c.get("/api/life/slots", params={"service": "日常保洁 3 小时", "day": "2026-11-20"}, headers=auth(me))
    assert r.json()["slots"][0]["hour"] == 8 and op.sent[-1].url.params["day"] == "2026-11-20"
    assert c.get("/api/life/slots", params={"service": "x"}).status_code == 401


# ---- B4-36 后台订单页、B5-41 投诉转物业、B4-35 分润记录：物业后台 ----


def _staff(role: str) -> dict:
    with SessionLocal() as db:
        s = db.scalars(select(Staff).where(Staff.role == role, Staff.active)).first()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}, s.name


def test_b4_36_b5_41_property_pages(c, op):
    headers, name = _staff("manager")
    r = c.get("/api/life/property/orders", params={"status": "已完成"}, headers=headers).json()
    assert r["params"] == {"community": OPERATOR_COMMUNITY, "status": "已完成", "app_only": "false"}
    assert c.get("/api/life/property/tickets", headers=headers).json()["path"] == "/property/tickets"
    r = c.post("/api/life/property/tickets/7/reply", json={"result": "已登记门禁卡"}, headers=headers).json()
    assert r["status"] == "visit" and r["staff"] == name  # 处理人记员工本人
    assert c.get("/api/life/property/splits", headers=headers).json()["path"] == "/property/splits"
    printer, _ = _staff("printer") if _has("printer") else (None, None)
    if printer:
        assert c.get("/api/life/property/orders", headers=printer).status_code == 403


def _has(role: str) -> bool:
    with SessionLocal() as db:
        return db.scalars(select(Staff).where(Staff.role == role, Staff.active)).first() is not None


# ---- B3-42 MCP 内部接口 ----

SVC = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


def test_b3_42_internal_draft(c, me, op):
    booked = len(op.orders)
    r = c.post(
        "/api/internal/life/drafts",
        json={"resident_id": me.id, "service": "日常保洁 3 小时", "appointment_at": at(2, 10)},
        headers=SVC,
    )
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["pay"] == 135.0 and d["offer"] == "金卡会员 9 折" and d["address"] == me.house.label
    assert d["link"].startswith("/r/s/life/book?service=") and "%2B08%3A00" in d["link"]
    assert len(op.orders) == booked  # 草稿不下单
    full = c.post(
        "/api/internal/life/drafts",
        json={"resident_id": me.id, "service": "日常保洁 3 小时", "appointment_at": at(2, 9)},
        headers=SVC,
    )
    assert full.status_code == 409 and "约满了" in full.json()["detail"]
    off = c.post(
        "/api/internal/life/drafts",
        json={"resident_id": me.id, "service": "开锁上门", "appointment_at": at(2, 10)},
        headers=SVC,
    )
    assert off.status_code == 404 and "还没有服务商" in off.json()["detail"]
    # 后台账号、居民令牌都调不了内部接口
    assert c.get("/api/internal/life/services", params={"resident_id": me.id}, headers=auth(me)).status_code == 401
    r = c.get("/api/internal/life/services", params={"resident_id": me.id, "category": "家政保洁"}, headers=SVC)
    assert [i["service"] for i in r.json()["items"]] == ["日常保洁 3 小时"]
    assert (
        c.get("/api/internal/life/services", params={"resident_id": me.id, "category": "x"}, headers=SVC).status_code
        == 400
    )
