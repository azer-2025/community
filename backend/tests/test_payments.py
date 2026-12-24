"""支付（A2-45～A2-47）：模拟支付全流程、回调验签与幂等（重放只记一次）、金额校验、超时关闭、部分退款。

业务用冲印单（B3-35）跑：它是第一个接支付的业务。作品直接写库，不调万相。
"""

import base64
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient
from g6_kit import new_resident
from ledger_kit import assert_purchase, purchase_entries
from sqlalchemy import func, select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.drawing import DrawingWork, PrintOrder
from app.models.houses import Building, House, Resident
from app.models.ledger import LedgerEntry
from app.models.payments import PayRefund, PayTxn
from app.rules.drawing import PRINT_SIZES
from app.rules.payments import PAY_WITHIN
from app.security import create_resident_token
from app.services import drawing, ledger, payments
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="支付测试楼")
        db.add(building)
        db.flush()
        house = House(building=building, unit="1", room="0201")
        db.add(house)
        db.flush()
        rows = {
            "me": Resident(house=house, name="支付业主", phone="19933330001", relation="业主", activated=True),
            "other": Resident(house=house, name="支付家属", phone="19933330002", relation="家属", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


@pytest.fixture
def c():
    with TestClient(app) as client_:
        yield client_


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def new_work(who: Resident) -> int:
    with SessionLocal() as db:
        work = DrawingWork(
            house_id=who.house_id, resident_id=who.id, kind="avatar", style="cartoon3d", status="done", labeled=True
        )
        db.add(work)
        db.commit()
        return work.id


def order(c, who, size="6in", qty=2) -> dict:
    r = c.post("/api/drawing/prints", json={"work_id": new_work(who), "size": size, "qty": qty}, headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def test_mock_pay_full_flow(c, people):
    me = people["me"]
    body = order(c, me)
    pay = body["pay"]
    assert pay["amount_fen"] == PRINT_SIZES["6in"][1] * 2, "金额服务端按单价 × 张数算"
    assert pay["status"] == "unpaid" and pay["channel"] == "mock"
    assert pay["prepay"]["mock_pay"] == f"/api/payments/{pay['no']}/mock-pay"
    assert body["order"]["status"] == "unpaid"
    assert not purchase_entries(c, auth(me), pay["no"])
    with SessionLocal() as db:
        fresh = payments.by_no(db, pay["no"])
        assert fresh.expires_at - fresh.created_at == PAY_WITHIN, "30 分钟内要付"

    paid = c.post(pay["prepay"]["mock_pay"], headers=auth(me)).json()
    assert paid["status"] == "paid" and paid["paid_at"]
    assert c.get(f"/api/payments/{pay['no']}", headers=auth(me)).json()["status_name"] == "已支付"
    assert c.get(f"/api/drawing/prints/{body['order']['id']}", headers=auth(me)).json()["status"] == "paid"
    entry = assert_purchase(c, auth(me), pay["no"], biz="print", paid_fen=pay["amount_fen"])
    assert entry["payment"]["biz_id"] == body["order"]["id"]
    with SessionLocal() as db:
        saved = payments.by_no(db, pay["no"])
        txns = db.scalars(select(PayTxn).where(PayTxn.order_id == saved.id)).all()
        assert len(txns) == 1 and txns[0].amount_fen == pay["amount_fen"]

    again = c.post(pay["prepay"]["mock_pay"], headers=auth(me))
    assert (again.status_code, again.json()["detail"]) == (409, "这笔已经付过了")


def test_only_payer_sees_order(c, people):
    pay = order(c, people["me"])["pay"]
    assert c.get(f"/api/payments/{pay['no']}", headers=auth(people["other"])).status_code == 404
    assert c.post(f"/api/payments/{pay['no']}/mock-pay", headers=auth(people["other"])).status_code == 404


def signed(no: str, txn: str, fen: int) -> tuple[bytes, dict[str, str]]:
    body = json.dumps({"order_no": no, "txn_id": txn, "amount_fen": fen}).encode()
    return body, {"x-mock-signature": payments.CHANNEL_IMPLS["mock"].sign(body)}


def test_notify_replay_counted_once(c, people):
    """同一笔渠道交易的回调来三次：只记一条流水，业务只处理一次，每次都回成功（A2-47）。"""
    body = order(c, people["me"])
    no, fen = body["pay"]["no"], body["pay"]["amount_fen"]
    raw, headers = signed(no, "TXN-REPLAY-1", fen)

    def notify():
        response = c.post("/api/payments/notify/mock", content=raw, headers=headers)
        return response.status_code, response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(notify) for _ in range(2)]
        assert all(attempt.result() == (200, {"code": "SUCCESS"}) for attempt in attempts)
    assert notify() == (200, {"code": "SUCCESS"})
    assert_purchase(c, auth(people["me"]), no, biz="print", paid_fen=fen)
    with SessionLocal() as db:
        saved = payments.by_no(db, no)
        assert saved.status == "paid"
        assert db.scalar(select(func.count()).select_from(PayTxn).where(PayTxn.order_id == saved.id)) == 1
        assert db.get(PrintOrder, body["order"]["id"]).status == "paid"


def test_purchase_ledger_write_failure_rolls_back(c, people, monkeypatch):
    me = people["me"]
    payment = order(c, me)["pay"]
    raw, headers = signed(payment["no"], "TXN-LEDGER-RETRY", payment["amount_fen"])
    record = ledger.record_purchase

    def fail_after_add(db, order):
        record(db, order)
        raise RuntimeError("ledger unavailable")

    with monkeypatch.context() as patch:
        patch.setattr(ledger, "record_purchase", fail_after_add)
        with pytest.raises(RuntimeError, match="ledger unavailable"):
            c.post("/api/payments/notify/mock", content=raw, headers=headers)
    with SessionLocal() as db:
        saved = payments.by_no(db, payment["no"])
        assert saved.status == "unpaid"
        assert db.scalar(select(PayTxn.id).where(PayTxn.order_id == saved.id)) is None
        assert db.scalar(select(LedgerEntry.id).where(LedgerEntry.pay_order_id == saved.id)) is None
    assert c.post("/api/payments/notify/mock", content=raw, headers=headers).status_code == 200
    assert_purchase(c, auth(me), payment["no"], biz="print", paid_fen=payment["amount_fen"])


@pytest.mark.parametrize("move_home", [False, True])
def test_purchase_ledger_keeps_checkout_household(c, people, move_home):
    payer = people["me"]
    payment = order(c, payer)["pay"]
    with SessionLocal() as db:
        occupant = db.get(Resident, payer.id)
        if move_home:
            new_house = House(building_id=occupant.house.building_id, unit="1", room="0202")
            db.add(new_house)
            db.flush()
            occupant.house_id = new_house.id
        else:
            occupant.relation = "租户"
        db.commit()
        changed_headers = auth(occupant)
    try:
        raw, headers = signed(payment["no"], f"TXN-SCOPE-{payment['no']}", payment["amount_fen"])
        assert c.post("/api/payments/notify/mock", content=raw, headers=headers).status_code == 200
        member_headers = auth(people["other"])
        entry = assert_purchase(c, member_headers, payment["no"], biz="print", paid_fen=payment["amount_fen"])
        path = f"/api/ledger/entries/{entry['id']}"
        assert c.get(path, headers=member_headers).json()["payment"]["order_path"] is None
        assert c.get(path, headers=changed_headers).status_code == 404
    finally:
        with SessionLocal() as db:
            occupant = db.get(Resident, payer.id)
            occupant.house_id, occupant.relation = payer.house_id, payer.relation
            db.commit()


def test_existing_checkout_without_household_can_still_be_paid(c, people):
    me = people["me"]
    payment = order(c, me)["pay"]
    with SessionLocal() as db:
        saved = payments.by_no(db, payment["no"])
        saved.ledger_house_id, saved.ledger_house_group = None, None
        db.commit()
    assert c.post(payment["prepay"]["mock_pay"], headers=auth(me)).json()["status"] == "paid"
    assert not purchase_entries(c, auth(me), payment["no"])


@pytest.mark.parametrize(
    ("tamper", "detail"),
    [
        ("signature", "签名不对"),
        ("amount", "金额对不上"),
        ("order", "没有这张支付单"),
    ],
)
def test_notify_rejected(c, people, tamper, detail):
    body = order(c, people["me"])
    no, fen = body["pay"]["no"], body["pay"]["amount_fen"]
    raw, headers = signed(
        "P-NOT-EXIST" if tamper == "order" else no, f"TXN-BAD-{tamper}", fen - 1 if tamper == "amount" else fen
    )
    if tamper == "signature":
        headers = {"x-mock-signature": "0" * 64}
    r = c.post("/api/payments/notify/mock", content=raw, headers=headers)
    assert r.status_code == 400 and detail in r.json()["detail"]
    with SessionLocal() as db:
        assert payments.by_no(db, no).status == "unpaid", "验签、金额不对都不记账"


def test_second_txn_on_paid_order_rejected(c, people):
    body = order(c, people["me"])
    no, fen = body["pay"]["no"], body["pay"]["amount_fen"]
    assert (
        c.post(
            "/api/payments/notify/mock", content=signed(no, "TXN-A", fen)[0], headers=signed(no, "TXN-A", fen)[1]
        ).status_code
        == 200
    )
    raw, headers = signed(no, "TXN-B", fen)
    r = c.post("/api/payments/notify/mock", content=raw, headers=headers)
    assert r.status_code == 400 and "另一笔交易" in r.json()["detail"]


def test_expired_order_closed_and_print_cancelled(c, people):
    me = people["me"]
    body = order(c, me)
    with SessionLocal() as db:
        saved = payments.by_no(db, body["pay"]["no"])
        saved.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    assert c.get(f"/api/payments/{body['pay']['no']}", headers=auth(me)).json()["status"] == "closed"
    assert c.get(f"/api/drawing/prints/{body['order']['id']}", headers=auth(me)).json()["status"] == "closed"
    r = c.post(body["pay"]["prepay"]["mock_pay"], headers=auth(me))
    assert (r.status_code, r.json()["detail"]) == (409, "订单已关闭，请重新下单")
    assert not purchase_entries(c, auth(me), body["pay"]["no"])


def test_late_payment_after_close_still_recorded(c, people):
    """关闭后渠道才通知钱到了：以渠道为准记为已支付，冲印单也恢复成待冲印。"""
    body = order(c, people["me"])
    no, fen = body["pay"]["no"], body["pay"]["amount_fen"]
    with SessionLocal() as db:
        saved = payments.by_no(db, no)
        saved.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
        payments.expire(db, saved)
        assert db.get(PrintOrder, body["order"]["id"]).status == "closed"
    raw, headers = signed(no, "TXN-LATE", fen)
    assert c.post("/api/payments/notify/mock", content=raw, headers=headers).status_code == 200
    with SessionLocal() as db:
        assert payments.by_no(db, no).status == "paid"
        assert db.get(PrintOrder, body["order"]["id"]).status == "paid"


def test_partial_refund(c, people):
    body = order(c, people["me"], qty=3)
    no, fen = body["pay"]["no"], body["pay"]["amount_fen"]
    c.post(body["pay"]["prepay"]["mock_pay"], headers=auth(people["me"]))
    with SessionLocal() as db:
        saved = payments.by_no(db, no)
        with pytest.raises(Exception, match="退款金额"):
            payments.refund(db, saved, fen + 1, "多退", "staff:1")
        payments.refund(db, saved, 100, "印坏一张，退一张钱", "staff:1")
        assert (saved.status, saved.refunded_fen) == ("paid", 100), "部分退款仍是已支付"
        assert_purchase(c, auth(people["me"]), no, biz="print", paid_fen=fen, refunded_fen=100)
        payments.refund(db, saved, fen - 100, "全退", "staff:1")
        assert (saved.status, saved.refunded_fen) == ("refunded", fen)
        assert db.scalar(select(func.count()).select_from(PayRefund).where(PayRefund.order_id == saved.id)) == 2
    assert_purchase(c, auth(people["me"]), no, biz="print", paid_fen=fen, refunded_fen=fen)


def test_same_refund_target_is_counted_once(c, people):
    me = people["me"]
    payment = order(c, me)["pay"]
    assert c.post(payment["prepay"]["mock_pay"], headers=auth(me)).status_code == 200

    def refund():
        with SessionLocal() as db:
            saved = payments.by_no(db, payment["no"])
            return payments.refund_to(db, saved, 100, "部分退款", "system:test") is not None

    with ThreadPoolExecutor(max_workers=2) as pool:
        done = [pool.submit(refund) for _ in range(2)]
        assert sum(task.result() for task in done) == 1
    assert_purchase(c, auth(me), payment["no"], biz="print", paid_fen=payment["amount_fen"], refunded_fen=100)


def test_mock_off_outside_dev(c, people, monkeypatch):
    monkeypatch.setattr(payments, "DEV_MODE", False)
    r = c.post(
        "/api/drawing/prints",
        json={"work_id": new_work(people["me"]), "size": "6in", "qty": 1},
        headers=auth(people["me"]),
    )
    assert (r.status_code, r.json()["detail"]) == (503, "「模拟支付」还没开通")
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(PrintOrder).where(PrintOrder.pay_no == "")) == 0, (
            "没建出半张单"
        )


def test_unknown_biz_rejected():
    with pytest.raises(ValueError, match="BIZ"):
        payments.on_paid("ticket")
    assert "print" in payments._on_paid and drawing._print_paid is payments._on_paid["print"]


class WechatStub:
    appid = "wx0000000000000001"
    app_appid = "wx0000000000000002"
    mchid = "1900000001"
    key_id = "PUB_KEY_ID_0001"
    api_key = b"t" * 32
    prepay_id = "wx-test-prepayment"

    def __init__(self):
        self.merchant = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.platform = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.requests = []
        self.paid = {}
        self.close_fails = False
        self.prepay_fails = False
        self.oauth_codes = {}
        self.refunds = {}
        self.refund_status = "SUCCESS"
        self.h5_url = "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=short-lived"

    def sign(self, body, *, age=0):
        stamp = str(int(time.time()) - age)
        nonce = "provider-nonce"
        signature = self.platform.sign(
            f"{stamp}\n{nonce}\n".encode() + body + b"\n", padding.PKCS1v15(), hashes.SHA256()
        )
        return {
            "Wechatpay-Timestamp": stamp,
            "Wechatpay-Nonce": nonce,
            "Wechatpay-Serial": self.key_id,
            "Wechatpay-Signature": base64.b64encode(signature).decode(),
        }

    def transaction(self, pay, ident="wx-transaction-001", **fields):
        return {
            "appid": self.appid,
            "mchid": self.mchid,
            "out_trade_no": pay["no"],
            "transaction_id": ident,
            "trade_type": "MWEB",
            "trade_state": "SUCCESS",
            "amount": {"total": pay["amount_fen"], "currency": "CNY"},
        } | fields

    def notice(self, data, *, age=0):
        cipher = AESGCM(self.api_key).encrypt(b"fixtureNonce", json.dumps(data).encode(), b"transaction")
        body = json.dumps(
            {
                "event_type": "TRANSACTION.SUCCESS",
                "resource_type": "encrypt-resource",
                "resource": {
                    "algorithm": "AEAD_AES_256_GCM",
                    "original_type": "transaction",
                    "associated_data": "transaction",
                    "nonce": "fixtureNonce",
                    "ciphertext": base64.b64encode(cipher).decode(),
                },
            }
        ).encode()
        return {"content": body, "headers": self.sign(body, age=age)}

    def respond(self, request):
        assert request.url.host == "api.mch.weixin.qq.com"
        auth = dict(re.findall(r'(\w+)="([^"]+)"', request.headers["Authorization"]))
        body = request.read()
        message = (
            f"{request.method}\n{request.url.raw_path.decode()}\n{auth['timestamp']}\n{auth['nonce_str']}\n".encode()
            + body
            + b"\n"
        )
        self.merchant.public_key().verify(
            base64.b64decode(auth["signature"]), message, padding.PKCS1v15(), hashes.SHA256()
        )
        self.requests.append((request.method, request.url.path, json.loads(body) if body else {}))
        path = request.url.path
        if (
            path in ("/v3/pay/transactions/h5", "/v3/pay/transactions/jsapi", "/v3/pay/transactions/app")
            and self.prepay_fails
        ):
            status, content = 500, {"code": "SYSTEM_ERROR"}
        elif path == "/v3/pay/transactions/h5":
            status, content = 200, {"h5_url": self.h5_url}
        elif path in ("/v3/pay/transactions/jsapi", "/v3/pay/transactions/app"):
            status, content = 200, {"prepay_id": self.prepay_id}
        elif path.endswith("/close"):
            no = path.split("/")[-2]
            if self.close_fails:
                status, content = 500, {"code": "SYSTEM_ERROR"}
            elif no in self.paid:
                status, content = 400, {"code": "ORDERPAID"}
            else:
                status, content = 204, None
        elif path == "/v3/refund/domestic/refunds":
            payload = json.loads(body)
            refund_no = payload["out_refund_no"]
            self.refunds[refund_no] = payload
            status, content = (
                200,
                {
                    "refund_id": f"wx-refund-{len(self.refunds):03d}",
                    "out_refund_no": refund_no,
                    "out_trade_no": payload["out_trade_no"],
                    "status": self.refund_status,
                    "amount": payload["amount"],
                },
            )
        else:
            no = path.split("/")[-1]
            status, content = (200, self.paid[no]) if no in self.paid else (404, {"code": "ORDER_NOT_EXIST"})
        raw = json.dumps(content).encode() if content is not None else b""
        return httpx.Response(status, content=raw, headers=self.sign(raw))


@pytest.fixture
def wechat(c, tmp_path, monkeypatch):
    fake = WechatStub()
    merchant_file = tmp_path / "merchant.pem"
    merchant_file.write_bytes(
        fake.merchant.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    platform_file = tmp_path / "platform.pem"
    platform_file.write_bytes(
        fake.platform.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    for name, value in {
        "DEV_MODE": False,
        "WECHAT_PAY_PRINT_ENABLED": True,
        "WECHAT_PAY_APPID": fake.appid,
        "WECHAT_PAY_APP_APPID": fake.app_appid,
        "WECHAT_PAY_APP_SECRET": "fixture-application-secret",
        "WECHAT_PAY_MCHID": fake.mchid,
        "WECHAT_PAY_CERT_SERIAL": "ABC123",
        "WECHAT_PAY_PRIVATE_KEY_FILE": str(merchant_file),
        "WECHAT_PAY_PUBLIC_KEY_ID": fake.key_id,
        "WECHAT_PAY_PUBLIC_KEY_FILE": str(platform_file),
        "WECHAT_PAY_APIV3_KEY": fake.api_key.decode(),
        "WECHAT_PAY_NOTIFY_URL": "https://example.test/api/payments/notify/wechat",
    }.items():
        monkeypatch.setattr(config, name, value)

    def request(method, url, **kwargs):
        with httpx.Client(transport=httpx.MockTransport(fake.respond)) as upstream:
            return upstream.request(method, url, **kwargs)

    def oauth_get(url, *, params, **kwargs):
        assert url == "https://api.weixin.qq.com/sns/oauth2/access_token"
        assert params["appid"] == fake.appid
        assert params["secret"] == config.WECHAT_PAY_APP_SECRET
        assert params["grant_type"] == "authorization_code"
        payer = fake.oauth_codes.pop(params["code"], None)
        return httpx.Response(200, json={"openid": payer}, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "request", request)
    monkeypatch.setattr(httpx, "get", oauth_get)
    return fake


def h5_checkout(pay, resident, *, client_ip="1.1.1.1"):
    with TestClient(app, client=(client_ip, 443)) as browser:
        return browser.post(f"/api/payments/{pay['no']}/wechat", headers=auth(resident), json={"mode": "h5"})


def test_wechat_h5_checkout_and_verified_callback(c, people, wechat):
    me = people["me"]
    body = order(c, me, qty=1)
    pay = body["pay"]
    path = f"/api/payments/{pay['no']}"
    assert pay["prepay"] == {"channel": "wechat"} and not wechat.requests
    assert h5_checkout(pay, people["other"]).status_code == 404
    assert h5_checkout(pay, me, client_ip="127.0.0.1").status_code == 400
    assert c.post(f"{path}/mock-pay", headers=auth(me)).status_code == 400
    for _ in range(2):
        reply = h5_checkout(pay, me)
        assert reply.status_code == 200 and reply.headers["cache-control"] == "private, no-store"
        checkout = reply.json()
        assert checkout["kind"] == "h5"
        target = urlsplit(checkout["url"])
        assert target.hostname == "wx.tenpay.com"
        assert parse_qs(target.query) == {
            "prepay_id": ["short-lived"],
            "redirect_url": [f"https://example.test/r/s/drawing/prints/{body['order']['id']}?wechat_return=1"],
        }
    assert len(wechat.requests) == 2 and wechat.requests[0] == wechat.requests[1]
    method, endpoint, payload = wechat.requests[0]
    assert (method, endpoint) == ("POST", "/v3/pay/transactions/h5")
    assert payload["out_trade_no"] == pay["no"]
    assert payload["amount"] == {"total": 300, "currency": "CNY"}
    assert payload["scene_info"] == {
        "payer_client_ip": "1.1.1.1",
        "h5_info": {"type": "Wap", "app_url": "https://example.test"},
    }

    notify = "/api/payments/notify/wechat"
    txn = wechat.transaction(pay)
    wrong_amount = {"total": pay["amount_fen"] + 1, "currency": "CNY"}
    assert c.post(notify, **wechat.notice(txn | {"amount": wrong_amount})).status_code == 400
    assert c.post(notify, **wechat.notice(txn | {"mchid": "1900000002"})).status_code == 400
    assert c.post(notify, **wechat.notice(txn | {"trade_type": "JSAPI"})).status_code == 400
    assert c.post(notify, **wechat.notice(txn, age=600)).status_code == 400
    signed_notice = wechat.notice(txn)
    assert c.post(notify, content=signed_notice["content"] + b" ", headers=signed_notice["headers"]).status_code == 400
    assert c.get(path, headers=auth(me)).json()["status"] == "unpaid"
    for _ in range(3):
        assert c.post(notify, **signed_notice).status_code == 200
    with SessionLocal() as db:
        saved = payments.by_no(db, pay["no"])
        assert saved.status == "paid" and db.get(PrintOrder, body["order"]["id"]).status == "paid"
        row = db.scalars(select(PayTxn).where(PayTxn.order_id == saved.id)).one()
        assert row.channel_txn_id == txn["transaction_id"]


def test_wechat_app_prepay_and_verified_callback(c, people, wechat):
    me = people["me"]
    body = order(c, me, qty=1)
    pay = body["pay"]
    path = f"/api/payments/{pay['no']}"
    assert pay["prepay"] == {"channel": "wechat"} and not wechat.requests
    assert c.post(f"{path}/app-prepay", headers=auth(people["other"])).status_code == 404
    assert c.post(f"{path}/mock-pay", headers=auth(me)).status_code == 400

    for _ in range(2):
        reply = c.post(f"{path}/app-prepay", headers=auth(me))
        assert reply.status_code == 200 and reply.headers["cache-control"] == "private, no-store"
        params = reply.json()
        assert params["appId"] == wechat.app_appid
        assert params["prepayId"] == wechat.prepay_id and params["packageValue"] == "Sign=WXPay"
        signed_data = "\n".join(params[key] for key in ("appId", "timeStamp", "nonceStr", "prepayId"))
        wechat.merchant.public_key().verify(
            base64.b64decode(params["sign"]), (signed_data + "\n").encode(), padding.PKCS1v15(), hashes.SHA256()
        )
    assert len(wechat.requests) == 1
    method, endpoint, payload = wechat.requests[0]
    assert (method, endpoint) == ("POST", "/v3/pay/transactions/app")
    assert payload["appid"] == wechat.app_appid
    assert payload["out_trade_no"] == pay["no"]
    assert payload["amount"] == {"total": pay["amount_fen"], "currency": "CNY"}
    assert c.post(f"{path}/wechat", headers=auth(me), json={"mode": "h5"}).status_code == 409

    notify = "/api/payments/notify/wechat"
    txn = wechat.transaction(pay, "wx-app-transaction-001", appid=wechat.app_appid, trade_type="APP")
    assert c.post(notify, **wechat.notice(txn | {"appid": wechat.appid})).status_code == 400
    assert c.post(notify, **wechat.notice(txn | {"trade_type": "MWEB"})).status_code == 400
    signed_notice = wechat.notice(txn)
    for _ in range(3):
        response = c.post(notify, **signed_notice)
        assert response.status_code == 200, response.text
    with SessionLocal() as db:
        saved = payments.by_no(db, pay["no"])
        assert saved.status == "paid" and db.get(PrintOrder, body["order"]["id"]).status == "paid"
        row = db.scalars(select(PayTxn).where(PayTxn.order_id == saved.id)).one()
        assert row.channel_txn_id == txn["transaction_id"]


def test_wechat_jsapi_oauth_is_bound_to_order_and_payer(c, people, wechat):
    me = people["me"]
    body = order(c, me)
    pay = body["pay"]
    path = f"/api/payments/{pay['no']}/wechat"

    def jsapi(**fields):
        return c.post(path, headers=auth(me), json={"mode": "jsapi", **fields})

    reply = jsapi().json()
    target = urlsplit(reply["url"])
    assert reply["kind"] == "authorize" and target.hostname == "open.weixin.qq.com"
    query = parse_qs(target.query)
    assert query["scope"] == ["snsapi_base"] and query["state"] == [reply["state"]]
    assert query["redirect_uri"] == [f"https://example.test/r/s/drawing/prints/{body['order']['id']}"]
    assert not wechat.requests
    code, state = "oauth-code", reply["state"]
    wechat.oauth_codes[code] = "openid-001"
    other_pay = order(c, me)["pay"]
    assert (
        c.post(
            f"/api/payments/{other_pay['no']}/wechat",
            headers=auth(me),
            json={"mode": "jsapi", "code": code, "state": state},
        ).status_code
        == 400
    )
    assert (
        c.post(path, headers=auth(people["other"]), json={"mode": "jsapi", "code": code, "state": state}).status_code
        == 404
    )
    assert jsapi(code=code).status_code == 422
    assert jsapi(code=code, state="wrong").status_code == 400
    for _ in range(2):
        state = jsapi().json()["state"]
        wechat.oauth_codes[code] = "openid-001"
        checkout = jsapi(code=code, state=state).json()
        assert checkout["kind"] == "jsapi"
        params = checkout["params"]
        assert params["package"] == f"prepay_id={wechat.prepay_id}" and params["signType"] == "RSA"
        signed_data = "\n".join(params[key] for key in ("appId", "timeStamp", "nonceStr", "package")) + "\n"
        wechat.merchant.public_key().verify(
            base64.b64decode(params["paySign"]), signed_data.encode(), padding.PKCS1v15(), hashes.SHA256()
        )
    assert jsapi(code=code, state=state).status_code == 400
    wechat.oauth_codes[code] = "other-openid"
    assert jsapi(code=code, state=jsapi().json()["state"]).status_code == 409
    assert h5_checkout(pay, me).status_code == 409
    assert len(wechat.requests) == 1
    method, endpoint, payload = wechat.requests[0]
    assert (method, endpoint) == ("POST", "/v3/pay/transactions/jsapi")
    assert payload["payer"] == {"openid": "openid-001"}
    assert payload["out_trade_no"] == pay["no"]
    wechat.paid[pay["no"]] = wechat.transaction(pay, "wx-jsapi-transaction", trade_type="JSAPI")
    checked = c.post(f"/api/payments/{pay['no']}/refresh", headers=auth(me))
    assert checked.status_code == 200 and checked.json()["status"] == "paid", checked.text


def test_wechat_provider_retry_keeps_original_order_and_mode(c, people, wechat):
    me = people["me"]
    pay = order(c, me)["pay"]
    path = f"/api/payments/{pay['no']}/wechat"
    wechat.prepay_fails = True
    assert h5_checkout(pay, me).status_code == 502
    assert c.post(path, headers=auth(me), json={"mode": "jsapi"}).status_code == 409
    wechat.prepay_fails = False
    wechat.h5_url = "https://example.test/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=invalid"
    assert h5_checkout(pay, me).status_code == 502
    assert all(request[2]["out_trade_no"] == pay["no"] for request in wechat.requests)


def test_wechat_query_and_close_do_not_misstate_payment(c, people, wechat):
    me = people["me"]
    settled = order(c, me)["pay"]
    late = order(c, me)
    late_pay = late["pay"]
    for pay in (settled, late_pay):
        assert h5_checkout(pay, me).status_code == 200
        with SessionLocal.begin() as db:
            payments.by_no(db, pay["no"]).expires_at = utcnow() - timedelta(seconds=1)

    wechat.paid[settled["no"]] = wechat.transaction(settled, "wx-paid-before-close")
    wechat.close_fails = True
    path = f"/api/payments/{late_pay['no']}"
    assert c.get(path, headers=auth(me)).status_code == 502
    with SessionLocal() as db:
        assert payments.by_no(db, late_pay["no"]).status == "unpaid"
    wechat.close_fails = False
    assert c.get(f"/api/payments/{settled['no']}", headers=auth(me)).json()["status"] == "paid"
    with SessionLocal() as db:
        assert payments.expire_wechat_orders(db, utcnow()) == 1
    assert c.get(path, headers=auth(me)).json()["status"] == "closed"

    notice = wechat.notice(wechat.transaction(late_pay, "wx-payment-after-close"))
    assert c.post("/api/payments/notify/wechat", **notice).status_code == 200
    assert c.get(path, headers=auth(me)).json()["status"] == "review"
    with SessionLocal() as db:
        saved = payments.by_no(db, late_pay["no"])
        assert db.get(PrintOrder, late["order"]["id"]).status == "closed"
        assert db.scalars(select(PayTxn).where(PayTxn.order_id == saved.id)).one().raw["review_required"]


def test_wechat_print_switch_does_not_send_other_businesses_to_wechat(c, people, wechat, monkeypatch):
    with SessionLocal() as db:
        nearby = payments.create(
            db, biz="nearby", biz_id=913, subject="其他业务", amount_fen=100, resident_id=people["me"].id
        )
        assert nearby.channel == "mock"
        db.rollback()
    monkeypatch.setattr(config, "DEV_MODE", True)
    reply = c.post(
        "/api/drawing/prints",
        json={"work_id": new_work(people["me"]), "size": "6in", "qty": 1},
        headers=auth(people["me"]),
    )
    assert reply.status_code == 503 and not wechat.requests


def test_membership_real_wechat_h5_checkout_and_grant(c, people, wechat, monkeypatch):
    monkeypatch.setattr(config, "PAYMENT_CHANNEL", "wechat")
    monkeypatch.setattr(config, "WECHAT_PAY_PRINT_ENABLED", False)
    me = people["me"]
    h = auth(me)
    wallet = c.get("/api/resident/points", headers=h).json()
    assert wallet["payable"] is True and wallet["mock"] is False

    reply = c.post("/api/resident/points/orders", headers=h, json={"sku": "plus-1", "key": uuid4().hex})
    assert reply.status_code == 200, reply.text
    pay = reply.json()
    assert pay["channel"] == "wechat" and pay["prepay"] == {"channel": "wechat"}
    assert pay["amount_fen"] == 990

    checkout = h5_checkout(pay, me)
    assert checkout.status_code == 200, checkout.text
    target = urlsplit(checkout.json()["url"])
    assert parse_qs(target.query)["redirect_url"] == ["https://example.test/r/points?wechat_return=1"]

    txn = wechat.transaction(pay, "wx-membership-h5-001")
    assert c.post("/api/payments/notify/wechat", **wechat.notice(txn)).status_code == 200
    wallet = c.get("/api/resident/points", headers=h).json()
    assert wallet["plan"] is not None and "悦享会员" in wallet["plan"]["title"]
    assert any(batch["kind"] == "member" for batch in wallet["batches"])


def test_membership_real_wechat_jsapi_return_url(c, people, wechat, monkeypatch):
    monkeypatch.setattr(config, "PAYMENT_CHANNEL", "wechat")
    monkeypatch.setattr(config, "WECHAT_PAY_PRINT_ENABLED", False)
    other = people["other"]
    h = auth(other)
    reply = c.post("/api/resident/points/orders", headers=h, json={"sku": "family-1", "key": uuid4().hex})
    assert reply.status_code == 200, reply.text
    pay = reply.json()

    authorize = c.post(f"/api/payments/{pay['no']}/wechat", headers=h, json={"mode": "jsapi"})
    assert authorize.status_code == 200, authorize.text
    data = authorize.json()
    assert data["kind"] == "authorize"
    assert parse_qs(urlsplit(data["url"]).query)["redirect_uri"] == ["https://example.test/r/points"]


def test_membership_real_wechat_app_prepay_and_grant(c, wechat, monkeypatch):
    monkeypatch.setattr(config, "PAYMENT_CHANNEL", "wechat")
    monkeypatch.setattr(config, "WECHAT_PAY_PRINT_ENABLED", False)
    me = new_resident("会员App")
    h = auth(me)
    reply = c.post("/api/resident/points/orders", headers=h, json={"sku": "family-1", "key": uuid4().hex})
    assert reply.status_code == 200, reply.text
    pay = reply.json()

    prepay = c.post(f"/api/payments/{pay['no']}/app-prepay", headers=h)
    assert prepay.status_code == 200, prepay.text
    params = prepay.json()
    assert params["appId"] == wechat.app_appid and params["prepayId"] == wechat.prepay_id

    txn = wechat.transaction(pay, "wx-membership-app-001", appid=wechat.app_appid, trade_type="APP")
    assert c.post("/api/payments/notify/wechat", **wechat.notice(txn)).status_code == 200
    wallet = c.get("/api/resident/points", headers=h).json()
    assert wallet["plan"] is not None and "家庭会员" in wallet["plan"]["title"]


def test_wechat_refund_goes_to_provider(c, people, wechat):
    me = people["me"]
    body = order(c, me, qty=1)
    pay = body["pay"]
    assert h5_checkout(pay, me).status_code == 200
    notified = c.post(
        "/api/payments/notify/wechat",
        **wechat.notice(wechat.transaction(pay, "wx-refund-test-001")),
    )
    assert notified.status_code == 200, notified.text
    with SessionLocal() as db:
        saved = payments.by_no(db, pay["no"])
        assert saved is not None and saved.status == "paid"
        refund = payments.refund(db, saved, saved.amount_fen, "居民取消", "resident:test")
        assert refund.channel_refund_id == "wx-refund-001"
        assert saved.status == "refunded" and saved.refunded_fen == saved.amount_fen
    calls = [payload for method, path, payload in wechat.requests if path == "/v3/refund/domestic/refunds"]
    assert len(calls) == 1
    assert calls[0]["out_trade_no"] == pay["no"]
    assert calls[0]["out_refund_no"] == f"R{pay['no'][-18:]}{pay['amount_fen']:010d}"
    assert calls[0]["amount"] == {"refund": pay["amount_fen"], "total": pay["amount_fen"], "currency": "CNY"}


def test_wechat_return_urls_for_shop_and_community(c, people, wechat, monkeypatch):
    monkeypatch.setattr(config, "PAYMENT_CHANNEL", "wechat")
    me = people["me"]
    cases = [
        ("shop", 9_000_001, f"/r/s/shops/orders/{9_000_001}"),
        ("community_item", 9_000_002, "/r/s/community/item-orders?tab=bought"),
        ("community_talent", 9_000_003, f"/r/s/community/talents/bookings/{9_000_003}"),
    ]
    for biz, biz_id, expected in cases:
        with SessionLocal() as db:
            created = payments.create(
                db, biz=biz, biz_id=biz_id, subject="返回页测试", amount_fen=100, resident_id=me.id
            )
            db.commit()
            pay = {"no": created.no, "amount_fen": created.amount_fen}
        reply = h5_checkout(pay, me)
        assert reply.status_code == 200, reply.text
        redirect = parse_qs(urlsplit(reply.json()["url"]).query)["redirect_url"][0]
        separator = "&" if "?" in expected else "?"
        assert redirect == f"https://example.test{expected}{separator}wechat_return=1"
