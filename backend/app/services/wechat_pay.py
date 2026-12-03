"""WeChat Pay v3 for a direct merchant's mobile app."""

import base64
import json
import re
import secrets
import time
from dataclasses import dataclass
from datetime import UTC
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx
from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from .. import config
from ..models.payments import PayOrder

ORIGIN = "https://api.mch.weixin.qq.com"


class BadNotice(ValueError):
    """The provider's identity or transaction data could not be verified."""


@dataclass(frozen=True)
class Notice:
    order_no: str
    txn_id: str
    amount_fen: int
    raw: dict


class WechatError(HTTPException):
    def __init__(self, code: str = ""):
        super().__init__(502, "微信支付暂不可用，请稍后重试")
        self.code = code


class WechatPay:
    name = "wechat"

    def __init__(
        self,
        *,
        appid: str,
        mchid: str,
        serial: str,
        merchant_key: rsa.RSAPrivateKey,
        public_key_id: str,
        public_key: rsa.RSAPublicKey,
        api_key: bytes,
        notify_url: str,
    ):
        self.appid = appid
        self.mchid = mchid
        self.serial = serial
        self.merchant_key = merchant_key
        self.public_key_id = public_key_id
        self.public_key = public_key
        self.aead = AESGCM(api_key)
        self.notify_url = notify_url

    @classmethod
    def configured(cls):
        url = urlsplit(config.WECHAT_PAY_NOTIFY_URL)
        if (
            config.DEV_MODE
            or not re.fullmatch(r"wx[0-9a-fA-F]{16}", config.WECHAT_PAY_APPID)
            or not re.fullmatch(r"[0-9]{6,32}", config.WECHAT_PAY_MCHID)
            or not re.fullmatch(r"[a-fA-F0-9]{1,64}", config.WECHAT_PAY_CERT_SERIAL)
            or not re.fullmatch(r"PUB_KEY_ID_[0-9]+", config.WECHAT_PAY_PUBLIC_KEY_ID)
            or len(config.WECHAT_PAY_APIV3_KEY.encode()) != 32
            or url.scheme != "https"
            or not url.hostname
            or url.username is not None
            or url.query
            or url.fragment
            or not url.path.endswith("/api/payments/notify/wechat")
        ):
            raise HTTPException(503, "冲印微信支付尚未配置")
        try:
            merchant = serialization.load_pem_private_key(
                Path(config.WECHAT_PAY_PRIVATE_KEY_FILE).read_bytes(), password=None
            )
            platform = serialization.load_pem_public_key(Path(config.WECHAT_PAY_PUBLIC_KEY_FILE).read_bytes())
            if not isinstance(merchant, rsa.RSAPrivateKey) or merchant.key_size != 2048:
                raise ValueError("merchant key")
            if not isinstance(platform, rsa.RSAPublicKey) or platform.key_size < 2048:
                raise ValueError("platform key")
        except (OSError, TypeError, ValueError) as exc:
            raise HTTPException(503, "冲印微信支付密钥不可用") from exc
        return cls(
            appid=config.WECHAT_PAY_APPID,
            mchid=config.WECHAT_PAY_MCHID,
            serial=config.WECHAT_PAY_CERT_SERIAL,
            merchant_key=merchant,
            public_key_id=config.WECHAT_PAY_PUBLIC_KEY_ID,
            public_key=platform,
            api_key=config.WECHAT_PAY_APIV3_KEY.encode(),
            notify_url=config.WECHAT_PAY_NOTIFY_URL,
        )

    def _sign(self, message: bytes) -> str:
        return base64.b64encode(self.merchant_key.sign(message, padding.PKCS1v15(), hashes.SHA256())).decode()

    def _verify_signature(self, body: bytes, headers) -> None:
        headers = httpx.Headers(headers)
        try:
            stamp, nonce = headers["Wechatpay-Timestamp"], headers["Wechatpay-Nonce"]
            if (
                headers["Wechatpay-Serial"] != self.public_key_id
                or not re.fullmatch(r"[0-9]{1,12}", stamp)
                or abs(int(stamp) - time.time()) > 300
                or not nonce
            ):
                raise BadNotice("微信支付签名不匹配")
            signature = base64.b64decode(headers["Wechatpay-Signature"], validate=True)
            self.public_key.verify(
                signature, f"{stamp}\n{nonce}\n".encode() + body + b"\n", padding.PKCS1v15(), hashes.SHA256()
            )
        except (InvalidSignature, KeyError, ValueError) as exc:
            raise BadNotice("微信支付签名无效") from exc

    def _request(self, method: str, path: str, payload: dict | None = None) -> dict:
        stamp, nonce = str(int(time.time())), secrets.token_hex(16)
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode() if payload is not None else b""
        signature = self._sign(f"{method}\n{path}\n{stamp}\n{nonce}\n".encode() + body + b"\n")
        auth = (
            f'WECHATPAY2-SHA256-RSA2048 mchid="{self.mchid}",nonce_str="{nonce}",'
            f'timestamp="{stamp}",serial_no="{self.serial}",signature="{signature}"'
        )
        try:
            response = httpx.request(
                method,
                ORIGIN + path,
                content=body if payload is not None else None,
                headers={
                    "Authorization": auth,
                    "Wechatpay-Serial": self.public_key_id,
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                },
                timeout=httpx.Timeout(8, connect=3),
                follow_redirects=False,
            )
            data = response.json() if response.content else {}
            if not isinstance(data, dict):
                raise ValueError("invalid response")
            # The upstream's error responses are not required to be signed.
            if not response.is_success:
                raise WechatError(str(data.get("code", "")))
            self._verify_signature(response.content, response.headers)
            return data
        except (httpx.RequestError, ValueError) as exc:
            raise WechatError() from exc

    def display_prepay(self, _order: PayOrder) -> dict:
        return {"channel": self.name}

    def create_prepay_id(self, order: PayOrder) -> str:
        response = self._request(
            "POST",
            "/v3/pay/transactions/app",
            {
                "appid": self.appid,
                "mchid": self.mchid,
                "out_trade_no": order.no,
                "description": order.subject,
                "notify_url": self.notify_url,
                "time_expire": order.expires_at.replace(tzinfo=UTC).isoformat(timespec="seconds"),
                "amount": {"total": order.amount_fen, "currency": "CNY"},
            },
        )
        ident = response.get("prepay_id")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", ident):
            raise WechatError()
        return ident

    def app_params(self, prepay_id: str) -> dict:
        stamp, nonce = str(int(time.time())), secrets.token_hex(16)
        return {
            "appId": self.appid,
            "partnerId": self.mchid,
            "prepayId": prepay_id,
            "packageValue": "Sign=WXPay",
            "nonceStr": nonce,
            "timeStamp": stamp,
            "sign": self._sign(f"{self.appid}\n{stamp}\n{nonce}\n{prepay_id}\n".encode()),
        }

    def _paid(self, data: dict) -> Notice:
        try:
            total = data["amount"]["total"]
            order_no = data["out_trade_no"]
            txn_id = data["transaction_id"]
            if (
                data["appid"] != self.appid
                or data["mchid"] != self.mchid
                or data["trade_type"] != "APP"
                or data["trade_state"] != "SUCCESS"
                or data["amount"]["currency"] != "CNY"
                or type(total) is not int
                or total <= 0
                or not re.fullmatch(r"[a-zA-Z0-9_-]{6,32}", order_no)
                or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", txn_id)
            ):
                raise BadNotice("微信支付交易信息不匹配")
        except (KeyError, TypeError) as exc:
            raise BadNotice("微信支付交易内容不完整") from exc
        return Notice(order_no, txn_id, total, {"trade_type": "APP", "currency": "CNY"})

    def verify(self, body: bytes, headers: dict[str, str]) -> Notice:
        self._verify_signature(body, headers)
        try:
            envelope = json.loads(body)
            resource = envelope["resource"]
            if (
                envelope["event_type"] != "TRANSACTION.SUCCESS"
                or envelope["resource_type"] != "encrypt-resource"
                or resource["algorithm"] != "AEAD_AES_256_GCM"
                or resource["original_type"] != "transaction"
            ):
                raise ValueError("unexpected event")
            plaintext = self.aead.decrypt(
                resource["nonce"].encode(),
                base64.b64decode(resource["ciphertext"], validate=True),
                resource.get("associated_data", "").encode(),
            )
            data = json.loads(plaintext)
        except (InvalidTag, AttributeError, KeyError, TypeError, ValueError) as exc:
            raise BadNotice("微信支付通知无法解密或格式错误") from exc
        return self._paid(data)

    def query(self, order_no: str) -> tuple[str, Notice | None]:
        path = f"/v3/pay/transactions/out-trade-no/{quote(order_no, safe='')}?mchid={self.mchid}"
        try:
            data = self._request("GET", path)
        except WechatError as exc:
            if exc.code in ("ORDER_NOT_EXIST", "ORDERNOTEXIST"):
                return "ABSENT", None
            raise
        if data.get("out_trade_no") != order_no or data.get("mchid") != self.mchid or data.get("appid") != self.appid:
            raise WechatError()
        state = data.get("trade_state")
        try:
            if state == "SUCCESS":
                return state, self._paid(data)
        except BadNotice as exc:
            raise WechatError() from exc
        if state in ("NOTPAY", "CLOSED", "USERPAYING"):
            return state, None
        raise WechatError()

    def close(self, order_no: str) -> bool:
        path = f"/v3/pay/transactions/out-trade-no/{quote(order_no, safe='')}/close"
        try:
            self._request("POST", path, {"mchid": self.mchid})
        except WechatError as exc:
            if exc.code in ("ORDER_NOT_EXIST", "ORDERNOTEXIST", "ORDERCLOSED"):
                return True
            if exc.code == "ORDERPAID":
                return False
            raise
        return True
