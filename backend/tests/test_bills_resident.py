"""物业缴费 · 居民端（A3-51～A3-53，D-137）：本户账单（待缴、已缴、怎么算的）、只能看和缴自己房的、合并缴费金额中台算
（部分前台已收的只缴剩余）、模拟支付回调记已缴出电子收据、重复回调不重复入账、勾选变了关掉旧单、缴费 MCP 用的内部接口。"""

import csv
import io
import itertools
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.bills import Bill, BillPayment, BillPaymentItem
from app.models.houses import Building, House, Resident
from app.models.ledger import LedgerEntry
from app.models.notify import NotifyMessage
from app.models.payments import PayTxn
from app.security import create_resident_token
from app.services import ledger, payments
from app.timeutil import cn_day_start, cn_today

N = itertools.count(1)


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def home() -> dict:
    """两套房：我家（我、家属、租户）三笔待缴、一笔前台已缴；邻居家一笔待缴。"""
    n = next(N)
    with SessionLocal() as db:
        b = Building(name=f"缴费测试楼{n}")
        db.add(b)
        db.flush()
        mine, other = House(building=b, unit="1", room="0101", area=89.6), House(building=b, unit="1", room="0102")
        db.add_all([mine, other])
        db.flush()
        me = Resident(house=mine, name="缴费业主", phone=f"1996600{n:02d}01", relation="业主", activated=True)
        kin = Resident(house=mine, name="缴费家属", phone=f"1996600{n:02d}02", relation="家属", activated=True)
        tenant = Resident(house=mine, name="缴费租户", phone=f"1996600{n:02d}03", relation="租户", activated=True)
        nb = Resident(house=other, name="邻居", phone=f"1996600{n:02d}04", relation="业主", activated=True)
        fee = Bill(house_id=mine.id, fee_type="物业服务费", period_start=date(2026, 10, 1), period_end=date(2026, 12, 1),
                   amount_fen=48384, counter_paid_fen=20000, due_date=date(2026, 11, 30),
                   calc="89.6㎡ × 1.80 元/㎡·月 × 3 个月")  # fmt: skip
        water = Bill(house_id=mine.id, fee_type="公摊水电", period_start=date(2026, 10, 1),
                     period_end=date(2026, 10, 1), amount_fen=2356, due_date=date(2026, 11, 15))  # fmt: skip
        water9 = Bill(house_id=mine.id, fee_type="公摊水电", period_start=date(2026, 9, 1),
                      period_end=date(2026, 9, 1), amount_fen=3120, due_date=date(2026, 10, 15))  # fmt: skip
        done = Bill(house_id=mine.id, fee_type="物业服务费", period_start=date(2026, 7, 1), period_end=date(2026, 9, 1),
                    amount_fen=48384, counter_paid_fen=48384, due_date=date(2026, 8, 31), status="paid",
                    paid_via="counter")  # fmt: skip
        theirs = Bill(house_id=other.id, fee_type="公摊水电", period_start=date(2026, 10, 1),
                      period_end=date(2026, 10, 1), amount_fen=1999, due_date=date(2026, 11, 15))  # fmt: skip
        db.add_all([me, kin, tenant, nb, fee, water, water9, done, theirs])
        db.commit()
        out = {"me": me, "kin": kin, "tenant": tenant, "nb": nb, "fee": fee, "water": water, "water9": water9,
               "done": done, "theirs": theirs}  # fmt: skip
        for v in out.values():
            db.refresh(v)
        db.expunge_all()
    return out


def test_list_my_bills(c, home):
    data = c.get("/api/bills/mine", headers=auth(home["me"])).json()
    ids = [b["id"] for b in data["items"]]
    assert home["theirs"].id not in ids, "邻居家的看不到"
    assert ids[:3] == [home["water9"].id, home["water"].id, home["fee"].id], "待缴按到期日排在前面"
    assert data["summary"]["unpaid"] == 3
    assert data["summary"]["unpaid_fen"] == 48384 - 20000 + 2356 + 3120
    fee = next(b for b in data["items"] if b["id"] == home["fee"].id)
    assert fee["due_fen"] == 28384 and fee["calc"].startswith("89.6㎡") and fee["status_name"] == "待缴"
    paid = c.get("/api/bills/mine", params={"status": "paid"}, headers=auth(home["me"])).json()
    assert [b["paid_via_name"] for b in paid["items"]] == ["前台"]
    assert paid["summary"]["unpaid"] == 3, "筛已缴时概览还是全部待缴"
    # 家属、租户（同一套房）也能看（D-107）
    assert len(c.get("/api/bills/mine", headers=auth(home["tenant"])).json()["items"]) == 4
    assert c.get(f"/api/bills/mine/bill/{home['fee'].id}", headers=auth(home["kin"])).json()["due_fen"] == 28384
    assert c.get(f"/api/bills/mine/bill/{home['theirs'].id}", headers=auth(home["me"])).status_code == 404
    assert c.get("/api/bills/mine").status_code == 401


def test_cannot_pay_others(c, home):
    r = c.post(
        "/api/bills/mine/pay", json={"bill_ids": [home["water"].id, home["theirs"].id]}, headers=auth(home["me"])
    )
    assert r.status_code == 404
    r = c.post("/api/bills/mine/pay", json={"bill_ids": [home["done"].id]}, headers=auth(home["me"]))
    assert r.status_code == 409, "已缴的不能再缴"
    assert c.post("/api/bills/mine/pay", json={"bill_ids": []}, headers=auth(home["me"])).status_code == 422


def test_pay_merged_amount_from_server(c, home):
    ids = [home["fee"].id, home["water"].id]
    body = {"bill_ids": ids, "amount_fen": 1}  # 前端传的金额不认
    data = c.post("/api/bills/mine/pay", json=body, headers=auth(home["kin"])).json()
    assert data["pay"]["amount_fen"] == data["payment"]["amount_fen"] == 28384 + 2356, "部分前台已收的只缴剩余"
    assert data["pay"]["biz"] == "bills" and data["payment"]["status"] == "unpaid"
    assert {i["bill_id"] for i in data["payment"]["items"]} == set(ids)
    # 同样几笔再点一次：接着用原来那张
    again = c.post("/api/bills/mine/pay", json={"bill_ids": ids[::-1]}, headers=auth(home["kin"])).json()
    assert again["pay"]["no"] == data["pay"]["no"]
    # 别人家的人看不到这张缴费单
    pid = data["payment"]["id"]
    assert c.get(f"/api/bills/mine/payments/{pid}", headers=auth(home["nb"])).status_code == 404
    unpaid = c.get(f"/api/bills/mine/payments/{pid}", headers=auth(home["me"])).json()
    assert unpaid["status"] == "unpaid" and unpaid["pay"]["prepay"]["mock_pay"]

    paid = c.post(data["pay"]["prepay"]["mock_pay"], headers=auth(home["kin"])).json()
    assert paid["status"] == "paid"
    bills = {b["id"]: b for b in c.get("/api/bills/mine", headers=auth(home["me"])).json()["items"]}
    for i in ids:
        assert bills[i]["status"] == "paid" and bills[i]["paid_via"] == "online" and bills[i]["receipt_id"] == pid
    assert bills[home["water9"].id]["status"] == "unpaid", "没勾的不动"
    receipt = c.get(f"/api/bills/mine/payments/{pid}", headers=auth(home["tenant"])).json()
    assert receipt["status"] == "paid" and receipt["receipt_no"].startswith("SJ") and receipt["payer"] == "缴费家属"
    assert "不是发票" in receipt["receipt_note"] and all(i["applied"] for i in receipt["items"])
    records = c.get("/api/bills/mine/payments", headers=auth(home["me"])).json()
    assert [r["id"] for r in records] == [pid]
    with SessionLocal() as db:
        msg = db.scalars(select(NotifyMessage).where(NotifyMessage.biz == "bills", NotifyMessage.target_id == home["kin"].id)).one()  # fmt: skip
        assert msg.link == f"/s/bills/receipts/{pid}"
    # 再付一次：已经付过了
    assert c.post(data["pay"]["prepay"]["mock_pay"], headers=auth(home["kin"])).status_code == 409


def test_export_matches_filtered_household_payments(c, home):
    day = date(2026, 12, 4)
    t0 = cn_day_start(day)
    with SessionLocal() as db:
        for resident, receipt, at, items in [
            (home["me"], "SJ-START", t0, [(home["fee"], 28384), (home["water"], 2356)]),
            (home["me"], "SJ-END", t0 + timedelta(days=1) - timedelta(seconds=1), [(home["water9"], 3120)]),
            (home["me"], "SJ-BEFORE", t0 - timedelta(seconds=1), [(home["fee"], 1)]),
            (home["me"], "SJ-AFTER", t0 + timedelta(days=1), [(home["fee"], 2)]),
            (home["nb"], "SJ-OTHER", t0, [(home["theirs"], 1999)]),
        ]:
            db.add(
                BillPayment(
                    house_id=resident.house_id,
                    resident_id=resident.id,
                    payer=resident.name,
                    amount_fen=sum(amount for _, amount in items),
                    status="paid",
                    receipt_no=receipt,
                    paid_at=at,
                    items=[BillPaymentItem(bill_id=bill.id, amount_fen=amount, applied=True) for bill, amount in items],
                )
            )
        db.commit()

    url = "/api/bills/mine/payments"
    query = {"start": day.isoformat(), "end": day.isoformat()}
    records = c.get(url, params=query, headers=auth(home["me"])).json()
    assert [p["receipt_no"] for p in records] == ["SJ-END", "SJ-START"]
    exported = c.get(url + "/export", params=query, headers=auth(home["kin"]))
    assert exported.status_code == 200 and exported.headers["content-type"].startswith("text/csv")
    assert exported.headers["cache-control"] == "private, no-store"
    assert exported.content.startswith(b"\xef\xbb\xbf")
    rows = list(csv.DictReader(io.StringIO(exported.content.decode("utf-8-sig"))))
    assert len(rows) == sum(len(p["items"]) for p in records)
    assert sum(Decimal(row["实付金额（元）"]) * 100 for row in rows) == sum(p["amount_fen"] for p in records)
    assert {int(row["账单编号"]) for row in rows} == {home[k].id for k in ("fee", "water", "water9")}
    assert [row["支付时间（北京时间）"] for row in rows] == [
        "2026-12-04T23:59:59+08:00",
        "2026-12-04T00:00:00+08:00",
        "2026-12-04T00:00:00+08:00",
    ]
    assert c.get(url + "/export", params=query).status_code == 401
    assert (
        c.get(
            url + "/export", params={"start": "2026-12-05", "end": "2026-12-04"}, headers=auth(home["me"])
        ).status_code
        == 400
    )
    empty = c.get(url + "/export", params={"end": "2026-12-03"}, headers=auth(home["nb"]))
    assert len(empty.content.decode("utf-8-sig").splitlines()) == 1


def test_replayed_callback_counts_once(c, home):
    data = c.post("/api/bills/mine/pay", json={"bill_ids": [home["water9"].id]}, headers=auth(home["me"])).json()
    with SessionLocal() as db:
        order = payments.by_no(db, data["pay"]["no"])
        body, headers = payments.MockChannel().paid_notice(order)
    for _ in range(3):
        r = c.post("/api/payments/notify/mock", content=body, headers=headers)
        assert r.status_code == 200 and r.json() == {"code": "SUCCESS"}
    with SessionLocal() as db:
        order = payments.by_no(db, data["pay"]["no"])
        assert db.scalar(select(func.count()).select_from(PayTxn).where(PayTxn.order_id == order.id)) == 1
        payment = db.get(BillPayment, data["payment"]["id"])
        assert payment.status == "paid"
        assert db.scalar(select(func.count()).select_from(NotifyMessage).where(NotifyMessage.link == f"/s/bills/receipts/{payment.id}")) == 1  # fmt: skip
        assert db.get(Bill, home["water9"].id).paid_via == "online"
    # 另一笔交易号、金额不对的回调不记
    forged = json.dumps({"order_no": data["pay"]["no"], "txn_id": "MOCKX", "amount_fen": 1}).encode()
    r = c.post(
        "/api/payments/notify/mock", content=forged, headers={"x-mock-signature": payments.MockChannel().sign(forged)}
    )
    assert r.status_code == 400


def test_ledger_payment_retry_and_refund(c, home, monkeypatch):
    owner, family = auth(home["me"]), auth(home["kin"])
    ledger_path = "/api/ledger/entries"
    original = c.post(
        "/api/bills/mine/pay", json={"bill_ids": [home["fee"].id, home["water"].id]}, headers=owner
    ).json()
    pid, no = original["payment"]["id"], original["pay"]["no"]
    with SessionLocal() as db:
        order = payments.by_no(db, no)
        order_id, amount = order.id, order.amount_fen
        body, headers = payments.MockChannel().paid_notice(order)
    assert c.get(ledger_path, headers=owner).json() == []

    record_payment = ledger.record_bill_payment

    def write_then_fail(*args, **kwargs):
        record_payment(*args, **kwargs)
        raise RuntimeError("test ledger write failure")

    with monkeypatch.context() as failure:
        failure.setattr(ledger, "record_bill_payment", write_then_fail)
        with pytest.raises(RuntimeError, match="test ledger write failure"):
            c.post("/api/payments/notify/mock", content=body, headers=headers)
    with SessionLocal() as db:
        assert payments.by_no(db, no).status == "unpaid"
        assert db.scalar(select(func.count()).select_from(PayTxn).where(PayTxn.order_id == order_id)) == 0
        assert db.scalar(select(func.count()).select_from(LedgerEntry).where(LedgerEntry.pay_order_id == order_id)) == 0

    def notify_payment():
        with SessionLocal() as db:
            return payments.notify(db, "mock", body, headers).id

    with SessionLocal() as stale_session:
        stale_order = payments.by_no(stale_session, no)
        assert stale_order.status == "unpaid"
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(notify_payment)
            second = pool.submit(notify_payment)
            assert first.result() == second.result() == order_id
        assert not payments.close(stale_session, stale_order)
        assert stale_order.status == "paid"
    (entry,) = c.get(ledger_path, headers=family).json()
    assert entry["source"] == "payment" and entry["kind"] == "expense"
    entry_url = f"{ledger_path}/{entry['id']}"
    assert entry["payment"] == {"bill_payment_id": pid, "paid_fen": amount, "refunded_fen": 0, "net_fen": amount}
    for person in ("tenant", "nb"):
        assert c.get(entry_url, headers=auth(home[person])).status_code == 404
        assert c.get(ledger_path, headers=auth(home[person])).json() == []
    assert c.delete(entry_url, headers=owner).status_code == 409
    assert (
        c.put(
            entry_url,
            json={"amount_fen": 1, "spent_on": entry["spent_on"], "merchant": "覆盖原付款"},
            headers=owner,
        ).status_code
        == 409
    )

    refund_day = (cn_today().replace(day=1) + timedelta(days=32)).replace(day=1)
    with SessionLocal() as db:
        refund = payments.refund(db, payments.by_no(db, no), 100, "测试部分退款", "staff:1")
        refund.created_at = cn_day_start(refund_day)
        db.commit()
    refund_month = c.get("/api/ledger/month", params={"month": refund_day.strftime("%Y-%m")}, headers=owner)
    assert refund_month.json()["expense_fen"] == 0
    partial = c.get(entry_url, headers=owner).json()
    assert partial["payment"]["refunded_fen"] == 100 and partial["payment"]["net_fen"] == amount - 100
    assert c.get("/api/ledger/month", headers=owner).json()["expense_fen"] == amount - 100
    with SessionLocal() as db:
        payments.refund(db, payments.by_no(db, no), amount - 100, "测试剩余退款", "staff:1")
    assert c.post("/api/payments/notify/mock", content=body, headers=headers).status_code == 200
    with SessionLocal() as db:
        assert payments.by_no(db, no).status == "refunded"
        assert db.scalar(select(func.count()).select_from(PayTxn).where(PayTxn.order_id == order_id)) == 1
    (refunded,) = c.get(ledger_path, headers=owner).json()
    assert refunded["id"] == entry["id"]
    assert refunded["amount_fen"] == refunded["payment"]["paid_fen"] == amount
    assert refunded["payment"]["refunded_fen"] == amount and refunded["payment"]["net_fen"] == 0
    assert c.get("/api/ledger/month", headers=owner).json()["expense_fen"] == 0
    assert c.get(f"/api/bills/mine/payments/{pid}", headers=owner).json()["amount_fen"] == amount


def test_replaced_bill_payment_uses_actual_payer_household(c, home):
    owner, tenant = auth(home["me"]), auth(home["tenant"])
    body = {"bill_ids": [home["fee"].id]}
    original = c.post("/api/bills/mine/pay", json=body, headers=owner).json()
    other_view = c.get(f"/api/bills/mine/payments/{original['payment']['id']}", headers=tenant).json()
    assert "pay" not in other_view
    new = c.post("/api/bills/mine/pay", json=body, headers=tenant).json()
    assert new["pay"]["no"] != original["pay"]["no"]
    assert c.post(original["pay"]["prepay"]["mock_pay"], headers=owner).status_code == 409
    assert c.get("/api/ledger/entries", headers=owner).json() == []
    assert c.get("/api/ledger/entries", headers=tenant).json() == []
    assert c.post(new["pay"]["prepay"]["mock_pay"], headers=tenant).status_code == 200
    assert c.get("/api/ledger/entries", headers=owner).json() == []
    (tenant_entry,) = c.get("/api/ledger/entries", headers=tenant).json()
    assert tenant_entry["payment"]["bill_payment_id"] == new["payment"]["id"]


def test_change_selection_closes_old(c, home):
    first = c.post("/api/bills/mine/pay", json={"bill_ids": [home["fee"].id]}, headers=auth(home["me"])).json()
    second = c.post("/api/bills/mine/pay", json={"bill_ids": [home["fee"].id, home["water"].id]}, headers=auth(home["me"])).json()  # fmt: skip
    assert second["pay"]["no"] != first["pay"]["no"]
    old = c.get(f"/api/bills/mine/payments/{first['payment']['id']}", headers=auth(home["me"])).json()
    assert old["status"] == "closed"
    assert c.post(first["pay"]["prepay"]["mock_pay"], headers=auth(home["me"])).status_code == 409


def test_bill_changed_while_paying_left_for_finance(c, home):
    data = c.post("/api/bills/mine/pay", json={"bill_ids": [home["water"].id]}, headers=auth(home["me"])).json()
    with SessionLocal() as db:  # 付款期间物业前台把这笔收了
        bill = db.get(Bill, home["water"].id)
        bill.counter_paid_fen, bill.status, bill.paid_via = bill.amount_fen, "paid", "counter"
        db.commit()
    assert c.post(data["pay"]["prepay"]["mock_pay"], headers=auth(home["me"])).json()["status"] == "paid"
    receipt = c.get(f"/api/bills/mine/payments/{data['payment']['id']}", headers=auth(home["me"])).json()
    assert [i["applied"] for i in receipt["items"]] == [False]
    with SessionLocal() as db:
        assert db.get(Bill, home["water"].id).paid_via == "counter"


def test_internal_query_for_mcp(c, home):
    svc = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
    data = c.get("/api/internal/bills/query", params={"resident_id": home["tenant"].id}, headers=svc).json()
    assert data["unpaid_count"] == 3 and data["unpaid_fen"] == 28384 + 2356 + 3120
    assert data["unpaid"][0]["text"].startswith("公摊水电 2026年9月 待缴 31.20 元")
    assert data["card"]["type"] == "service" and data["card"]["link"] == "/s/bills/"
    assert c.get("/api/internal/bills/query", params={"resident_id": home["me"].id}, headers=auth(home["me"])).status_code == 401  # fmt: skip
    assert c.get("/api/internal/bills/query", params={"resident_id": 999999}, headers=svc).status_code == 403
