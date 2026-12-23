"""微信支付 v3 真实通道（Native 扫码支付 / H5 支付 / 回调公钥验签解密 / 查单 / 退款）。

凭据全部从环境变量与挂载的 .pem 文件读取，不入仓库。
"""

from __future__ import annotations

import base64
import json
import logging
import secrets
import time
from pathlib import Path
from typing import TYPE_CHECKING

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from .. import config

if TYPE_CHECKING:
    from ..models.payments import PayOrder, PayRefund
    from .payments import Notice

logger = logging.getLogger(__name__)
API_HOST = "https://api.mch.weixin.qq.com"
TIMEOUT = 15


def is_configured() -> bool:
    return bool(
        config.WECHAT_PAY_APP_ID
        and config.WECHAT_PAY_MCH_ID
        and config.WECHAT_PAY_MCH_SERIAL_NO
        and config.WECHAT_PAY_APIV3_KEY
        and config.WECHAT_PAY_PRIVATE_KEY_PATH
        and Path(config.WECHAT_PAY_PRIVATE_KEY_PATH).is_file()
    )


def _load_private_key():
    p = Path(config.WECHAT_PAY_PRIVATE_KEY_PATH)
    if not p.is_file():
        raise HTTPException(503, "微信支付商户私钥未配置")
    return serialization.load_pem_private_key(p.read_bytes(), password=None)


def _load_public_key():
    p = Path(config.WECHAT_PAY_PUBLIC_KEY_PATH)
    if not p.is_file():
        return None
    return serialization.load_pem_public_key(p.read_bytes())


def _sign_request(method: str, url_path: str, timestamp: str, nonce: str, body: str) -> str:
    message = f"{method}\n{url_path}\n{timestamp}\n{nonce}\n{body}\n".encode("utf-8")
    key = _load_private_key()
    sig = key.sign(message, padding.PKCS1v15(), hashes.SHA256())
    return base64.b64encode(sig).decode("ascii")


def _auth_header(method: str, url_path: str, body: str) -> str:
    ts = str(int(time.time()))
    nonce = secrets.token_hex(16)
    sig = _sign_request(method, url_path, ts, nonce, body)
    return (
        f'WECHATPAY2-SHA256-RSA2048 mchid="{config.WECHAT_PAY_MCH_ID}",'
        f'nonce_str="{nonce}",signature="{sig}",timestamp="{ts}",'
        f'serial_no="{config.WECHAT_PAY_MCH_SERIAL_NO}"'
    )


def _request(method: str, url_path: str, payload: dict | None = None) -> dict:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) if payload is not None else ""
    headers = {
        "Authorization": _auth_header(method, url_path, body),
        "Accept": "application/json",
        "User-Agent": "hys-community-pay/1.0",
    }
    if payload is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    if config.WECHAT_PAY_PUBLIC_KEY_ID:
        headers["Wechatpay-Serial"] = config.WECHAT_PAY_PUBLIC_KEY_ID
    try:
        with httpx.Client(timeout=TIMEOUT) as client:
            if method == "GET":
                resp = client.get(f"{API_HOST}{url_path}", headers=headers)
            else:
                resp = client.post(f"{API_HOST}{url_path}", content=body.encode("utf-8"), headers=headers)
    except httpx.HTTPError as e:
        logger.warning("微信支付请求网络异常 %s: %s", url_path, e)
        raise HTTPException(502, "连接微信支付服务超时，请稍后再试") from e

    data = {}
    try:
        data = resp.json() if resp.content else {}
    except ValueError:
        pass
    if resp.status_code >= 400:
        code = data.get("code", resp.status_code)
        msg = data.get("message", resp.text[:160])
        logger.warning("微信支付接口报错 %s -> %s %s", url_path, code, msg)
        raise HTTPException(502, f"微信支付下单失败（{code}）：{msg}")
    return data


def _decrypt_resource(resource: dict) -> dict:
    key = config.WECHAT_PAY_APIV3_KEY.encode("utf-8")
    nonce = resource["nonce"].encode("utf-8")
    aad = (resource.get("associated_data") or "").encode("utf-8")
    ciphertext = base64.b64decode(resource["ciphertext"])
    plain = AESGCM(key).decrypt(nonce, ciphertext, aad)
    return json.loads(plain.decode("utf-8"))


def _verify_signature(body: bytes, headers: dict[str, str]) -> None:
    pub = _load_public_key()
    if pub is None:
        raise ValueError("微信支付公钥未配置")
    ts = headers.get("wechatpay-timestamp", "")
    nonce = headers.get("wechatpay-nonce", "")
    sig_b64 = headers.get("wechatpay-signature", "")
    if not ts or not nonce or not sig_b64:
        raise ValueError("缺少微信支付回调签名头")
    msg = f"{ts}\n{nonce}\n".encode("utf-8") + body + b"\n"
    try:
        pub.verify(base64.b64decode(sig_b64), msg, padding.PKCS1v15(), hashes.SHA256())
    except (InvalidSignature, ValueError) as e:
        raise ValueError("微信支付回调签名校验失败") from e


class WechatChannel:
    """微信支付 v3 渠道：支持 Native 扫码与 H5 唤起，公钥验签回调，主动查单与原路退款。"""

    name = "wechat"

    def prepay(self, order: PayOrder) -> dict:
        return {
            "channel": self.name,
            "native_url": f"/api/payments/{order.no}/wechat/native",
            "h5_url": f"/api/payments/{order.no}/wechat/h5",
            "query_url": f"/api/payments/{order.no}",
        }

    def create_native(self, order: PayOrder) -> str:
        payload = {
            "appid": config.WECHAT_PAY_APP_ID,
            "mchid": config.WECHAT_PAY_MCH_ID,
            "description": (order.subject or "社区服务缴费")[:60],
            "out_trade_no": order.no,
            "notify_url": config.WECHAT_PAY_NOTIFY_URL,
            "amount": {"total": int(order.amount_fen), "currency": "CNY"},
        }
        data = _request("POST", "/v3/pay/transactions/native", payload)
        code_url = data.get("code_url", "")
        if not code_url:
            raise HTTPException(502, "微信支付未返回二维码链接")
        return code_url

    def create_h5(self, order: PayOrder, client_ip: str) -> str:
        payload = {
            "appid": config.WECHAT_PAY_APP_ID,
            "mchid": config.WECHAT_PAY_MCH_ID,
            "description": (order.subject or "社区服务缴费")[:60],
            "out_trade_no": order.no,
            "notify_url": config.WECHAT_PAY_NOTIFY_URL,
            "amount": {"total": int(order.amount_fen), "currency": "CNY"},
            "scene_info": {
                "payer_client_ip": client_ip or "127.0.0.1",
                "h5_info": {"type": "Wap", "app_name": "灵邻", "app_url": "https://app.aiszjt.com"},
            },
        }
        data = _request("POST", "/v3/pay/transactions/h5", payload)
        h5_url = data.get("h5_url", "")
        if not h5_url:
            raise HTTPException(502, "微信支付未返回 H5 支付链接")
        return h5_url

    def query_order(self, order_no: str) -> Notice | None:
        from .payments import Notice

        if not is_configured():
            return None
        url_path = f"/v3/pay/transactions/out-trade-no/{order_no}?mchid={config.WECHAT_PAY_MCH_ID}"
        try:
            data = _request("GET", url_path)
        except HTTPException:
            return None
        if data.get("trade_state") != "SUCCESS":
            return None
        amount = int((data.get("amount") or {}).get("total") or 0)
        txn_id = str(data.get("transaction_id") or "")
        if not txn_id or amount <= 0:
            return None
        return Notice(order_no=str(data.get("out_trade_no") or order_no), txn_id=txn_id, amount_fen=amount, raw=data)

    def verify(self, body: bytes, headers: dict[str, str]) -> Notice:
        from .payments import BadNotice, Notice

        try:
            _verify_signature(body, headers)
            envelope = json.loads(body.decode("utf-8"))
            resource = envelope.get("resource") or {}
            data = _decrypt_resource(resource)
        except Exception as e:
            raise BadNotice(str(e)) from e

        if data.get("trade_state") != "SUCCESS":
            raise BadNotice(f"交易未成功：{data.get('trade_state')}")
        try:
            order_no = str(data["out_trade_no"])
            txn_id = str(data["transaction_id"])
            amount_fen = int(data["amount"]["total"])
        except (KeyError, TypeError, ValueError) as e:
            raise BadNotice("微信支付回调字段缺失") from e
        return Notice(order_no=order_no, txn_id=txn_id, amount_fen=amount_fen, raw=data)

    def refund(self, order: PayOrder, refund: PayRefund) -> str:
        payload = {
            "out_trade_no": order.no,
            "out_refund_no": refund.no,
            "reason": (refund.reason or "社区服务退款")[:80],
            "amount": {
                "refund": int(refund.amount_fen),
                "total": int(order.amount_fen),
                "currency": "CNY",
            },
        }
        data = _request("POST", "/v3/refund/domestic/refunds", payload)
        return str(data.get("refund_id") or refund.no)
