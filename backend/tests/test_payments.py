"""支付（A2-45～A2-47）：模拟支付全流程、回调验签与幂等（重放只记一次）、金额校验、超时关闭、部分退款。

业务用冲印单（B3-35）跑：它是第一个接支付的业务。作品直接写库，不调万相。
"""

import base64
import json
import re
import time
from datetime import timedelta

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.drawing import DrawingWork, PrintOrder
from app.models.houses import Building, House, Resident
from app.models.payments import PayRefund, PayTxn
from app.rules.drawing import PRINT_SIZES
from app.rules.payments import PAY_WITHIN
from app.security import create_resident_token
from app.services import drawing, payments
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
    with SessionLocal() as db:
        fresh = payments.by_no(db, pay["no"])
        assert fresh.expires_at - fresh.created_at == PAY_WITHIN, "30 分钟内要付"

    paid = c.post(pay["prepay"]["mock_pay"], headers=auth(me)).json()
    assert paid["status"] == "paid" and paid["paid_at"]
    assert c.get(f"/api/payments/{pay['no']}", headers=auth(me)).json()["status_name"] == "已支付"
    assert c.get(f"/api/drawing/prints/{body['order']['id']}", headers=auth(me)).json()["status"] == "paid"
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
    for _ in range(3):
        r = c.post("/api/payments/notify/mock", content=raw, headers=headers)
        assert (r.status_code, r.json()) == (200, {"code": "SUCCESS"})
    with SessionLocal() as db:
        saved = payments.by_no(db, no)
        assert saved.status == "paid"
        assert db.scalar(select(func.count()).select_from(PayTxn).where(PayTxn.order_id == saved.id)) == 1
        assert db.get(PrintOrder, body["order"]["id"]).status == "paid"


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
        payments.refund(db, saved, fen - 100, "全退", "staff:1")
        assert (saved.status, saved.refunded_fen) == ("refunded", fen)
        assert db.scalar(select(func.count()).select_from(PayRefund).where(PayRefund.order_id == saved.id)) == 2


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
            "trade_type": "APP",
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
        if path == "/v3/pay/transactions/app":
            status, content = 200, {"prepay_id": self.prepay_id}
        elif path.endswith("/close"):
            no = path.split("/")[-2]
            if self.close_fails:
                status, content = 500, {"code": "SYSTEM_ERROR"}
            elif no in self.paid:
                status, content = 400, {"code": "ORDERPAID"}
            else:
                status, content = 204, None
        else:
            no = path.split("/")[-1]
            status, content = 200, self.paid[no]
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

    monkeypatch.setattr(httpx, "request", request)
    return fake


def test_wechat_app_prepay_and_verified_callback(c, people, wechat):
    me = people["me"]
    body = order(c, me)
    pay = body["pay"]
    path = f"/api/payments/{pay['no']}"
    assert pay["prepay"] == {"channel": "wechat"} and not wechat.requests
    assert c.post(f"{path}/app-prepay", headers=auth(people["other"])).status_code == 404
    assert c.post(f"{path}/mock-pay", headers=auth(me)).status_code == 400

    for _ in range(2):
        reply = c.post(f"{path}/app-prepay", headers=auth(me))
        assert reply.status_code == 200 and reply.headers["cache-control"] == "private, no-store"
        params = reply.json()
        assert params["prepayId"] == wechat.prepay_id and params["packageValue"] == "Sign=WXPay"
        signed_data = "\n".join(params[key] for key in ("appId", "timeStamp", "nonceStr", "prepayId"))
        wechat.merchant.public_key().verify(
            base64.b64decode(params["sign"]), (signed_data + "\n").encode(), padding.PKCS1v15(), hashes.SHA256()
        )
    assert len(wechat.requests) == 1
    method, endpoint, payload = wechat.requests[0]
    assert (method, endpoint) == ("POST", "/v3/pay/transactions/app")
    assert payload["out_trade_no"] == pay["no"]
    assert payload["amount"] == {"total": pay["amount_fen"], "currency": "CNY"}

    notify = "/api/payments/notify/wechat"
    txn = wechat.transaction(pay)
    wrong_amount = {"total": pay["amount_fen"] + 1, "currency": "CNY"}
    assert c.post(notify, **wechat.notice(txn | {"amount": wrong_amount})).status_code == 400
    assert c.post(notify, **wechat.notice(txn | {"mchid": "1900000002"})).status_code == 400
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


def test_wechat_app_query_and_close_do_not_misstate_payment(c, people, wechat):
    me = people["me"]
    settled = order(c, me)["pay"]
    late = order(c, me)
    late_pay = late["pay"]
    for pay in (settled, late_pay):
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
