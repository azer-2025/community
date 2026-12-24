"""WeChat Pay v3 for a direct merchant's resident web and mobile checkout."""

import base64
import hmac
import json
import logging
import re
import secrets
import time
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urlsplit, urlunsplit

import httpx
from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from .. import config
from ..models.payments import PayOrder, PayRefund

ORIGIN = "https://api.mch.weixin.qq.com"
OAUTH_ORIGIN = "https://open.weixin.qq.com/connect/oauth2/authorize"
OAUTH_TOKEN_URL = "https://api.weixin.qq.com/sns/oauth2/access_token"
WEB_TRADE_TYPES = frozenset({"JSAPI", "MWEB", "NATIVE"})
APP_TRADE_TYPES = frozenset({"APP"})
TRADE_TYPES = WEB_TRADE_TYPES | APP_TRADE_TYPES
log = logging.getLogger(__name__)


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
    def __init__(
        self,
        *,
        appid: str,
        app_appid: str,
        mchid: str,
        serial: str,
        merchant_key: rsa.RSAPrivateKey,
        public_key_id: str,
        public_key: rsa.RSAPublicKey,
        api_key: bytes,
        notify_url: str,
    ):
        self.appid = appid
        self.app_appid = app_appid
        self.mchid = mchid
        self.serial = serial
        self.merchant_key = merchant_key
        self.public_key_id = public_key_id
        self.public_key = public_key
        self.aead = AESGCM(api_key)
        self.notify_url = notify_url
        origin = urlsplit(notify_url)
        self.site = f"{origin.scheme}://{origin.netloc}"

    @classmethod
    def configured(cls):
        url = urlsplit(config.WECHAT_PAY_NOTIFY_URL)
        appid = config.WECHAT_PAY_APPID
        app_appid = config.WECHAT_PAY_APP_APPID
        if (
            (config.DEV_MODE and config.PAYMENT_CHANNEL != "wechat")
            or not (appid or app_appid)
            or (appid and not re.fullmatch(r"wx[0-9a-fA-F]{16}", appid))
            or (app_appid and not re.fullmatch(r"wx[0-9a-fA-F]{16}", app_appid))
            or not re.fullmatch(r"[0-9]{6,32}", config.WECHAT_PAY_MCHID)
            or not re.fullmatch(r"[a-fA-F0-9]{1,64}", config.WECHAT_PAY_CERT_SERIAL)
            or not re.fullmatch(r"PUB_KEY_ID_[0-9]+", config.WECHAT_PAY_PUBLIC_KEY_ID)
            or len(config.WECHAT_PAY_APIV3_KEY.encode()) != 32
            or url.scheme != "https"
            or not url.hostname
            or url.username is not None
            or url.query
            or url.fragment
            or url.path != "/api/payments/notify/wechat"
        ):
            raise HTTPException(503, "微信支付尚未配置")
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
            raise HTTPException(503, "微信支付密钥不可用") from exc
        return cls(
            appid=appid,
            app_appid=app_appid,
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

    def _verify_signature(self, body: bytes, headers: Mapping[str, str]) -> None:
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
                code = str(data.get("code", ""))
                log.warning(
                    "WeChat Pay API error: method=%s path=%s status=%s code=%s message=%s",
                    method,
                    path,
                    response.status_code,
                    code,
                    data.get("message", ""),
                )
                raise WechatError(code)
            if response.status_code != 204 or "Wechatpay-Signature" in response.headers:
                self._verify_signature(response.content, response.headers)
            return data
        except (httpx.RequestError, ValueError) as exc:
            log.warning(
                "WeChat Pay request failed: method=%s path=%s error=%s: %s",
                method,
                path,
                type(exc).__name__,
                exc,
            )
            raise WechatError() from exc

    def _order_request(
        self, endpoint: str, order: PayOrder, checkout_fields: dict, *, appid: str | None = None
    ) -> dict:
        return self._request(
            "POST",
            f"/v3/pay/transactions/{endpoint}",
            {
                "appid": appid or self.appid,
                "mchid": self.mchid,
                "out_trade_no": order.no,
                "description": order.subject,
                "notify_url": self.notify_url,
                "time_expire": order.expires_at.replace(tzinfo=UTC).isoformat(timespec="seconds"),
                "amount": {"total": order.amount_fen, "currency": "CNY"},
                **checkout_fields,
            },
        )

    def _return_url(self, order: PayOrder) -> str:
        if order.biz == "bills":
            return f"{self.site}/r/s/bills/"
        if order.biz == "resident_points":
            return f"{self.site}/r/points"
        if order.biz == "shop":
            return f"{self.site}/r/s/shops/orders/{order.biz_id}"
        if order.biz == "community_item":
            return f"{self.site}/r/s/community/item-orders?tab=bought"
        if order.biz == "community_talent":
            return f"{self.site}/r/s/community/talents/bookings/{order.biz_id}"
        return f"{self.site}/r/s/drawing/prints/{order.biz_id}"

    def native_checkout(self, order: PayOrder) -> tuple[str, str]:
        response = self._order_request("native", order, {})
        code_url = response.get("code_url")
        if not isinstance(code_url, str) or not code_url:
            raise WechatError()
        qr_svg = ""
        try:
            import segno

            qr_svg = segno.make(code_url, error="m").svg_data_uri(scale=6, border=2, dark="#111114", light="#ffffff")
        except Exception as exc:  # noqa: BLE001 - 二维码生成失败时仍把 code_url 交给收银台
            log.warning("WeChat Native QR render failed: %s", exc)
        return code_url, qr_svg

    def h5_checkout(self, order: PayOrder, payer_ip: str) -> str:
        response = self._order_request(
            "h5",
            order,
            {
                "scene_info": {"payer_client_ip": payer_ip, "h5_info": {"type": "Wap", "app_url": self.site}},
            },
        )
        raw = response.get("h5_url")
        if not isinstance(raw, str):
            raise WechatError()
        target = urlsplit(raw)
        if (
            target.scheme != "https"
            or target.netloc != "wx.tenpay.com"
            or target.path != "/cgi-bin/mmpayweb-bin/checkmweb"
            or "redirect_url" in parse_qs(target.query, keep_blank_values=True)
            or target.fragment
        ):
            raise WechatError()
        back = self._return_url(order) + ("&" if "?" in self._return_url(order) else "?") + "wechat_return=1"
        query = f"{target.query}&" if target.query else ""
        query += urlencode({"redirect_url": back})
        return urlunsplit(target._replace(query=query))

    @staticmethod
    def _auth_signature(order: PayOrder, message: str) -> str:
        bound = f"wechat-web-pay:{order.resident_id}:{order.no}:{message}"
        return hmac.digest(config.SECRET_KEY.encode(), bound.encode(), "sha256").hex()

    def authorize(self, order: PayOrder) -> tuple[str, str]:
        if not config.WECHAT_PAY_APP_SECRET:
            raise HTTPException(503, "公众号网页支付尚未配置")
        challenge = f"{int(time.time()):012x}{secrets.token_hex(16)}"
        state = challenge + self._auth_signature(order, challenge)
        query = urlencode(
            {
                "appid": self.appid,
                "redirect_uri": self._return_url(order),
                "response_type": "code",
                "scope": "snsapi_base",
                "state": state,
            }
        )
        return f"{OAUTH_ORIGIN}?{query}#wechat_redirect", state

    def payer(self, order: PayOrder, state: str, code: str) -> tuple[str, str]:
        if not config.WECHAT_PAY_APP_SECRET:
            raise HTTPException(503, "公众号网页支付尚未配置")
        if not re.fullmatch(r"[a-f0-9]{108}", state):
            raise HTTPException(400, "微信授权已失效，请重新发起")
        challenge, signature = state[:44], state[44:]
        if not 0 <= time.time() - int(challenge[:12], 16) < 300 or not hmac.compare_digest(
            signature, self._auth_signature(order, challenge)
        ):
            raise HTTPException(400, "微信授权已失效，请重新发起")
        try:
            response = httpx.get(
                OAUTH_TOKEN_URL,
                params={
                    "appid": self.appid,
                    "secret": config.WECHAT_PAY_APP_SECRET,
                    "code": code,
                    "grant_type": "authorization_code",
                },
                timeout=httpx.Timeout(8, connect=3),
                follow_redirects=False,
            )
            response.raise_for_status()
            data = response.json()
        except (httpx.HTTPError, ValueError):
            # The upstream URL contains the public-account secret.
            raise WechatError() from None
        openid = data.get("openid") if isinstance(data, dict) else None
        if not isinstance(openid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", openid):
            raise HTTPException(400, "微信授权未完成或已过期，请重新发起")
        return openid, self._auth_signature(order, f"payer:{openid}")

    def jsapi_prepay_id(self, order: PayOrder, openid: str) -> str:
        response = self._order_request("jsapi", order, {"payer": {"openid": openid}})
        ident = response.get("prepay_id")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", ident):
            raise WechatError()
        return ident

    def jsapi_params(self, prepay_id: str) -> dict:
        stamp, nonce = str(int(time.time())), secrets.token_hex(16)
        package = f"prepay_id={prepay_id}"
        return {
            "appId": self.appid,
            "package": package,
            "nonceStr": nonce,
            "timeStamp": stamp,
            "signType": "RSA",
            "paySign": self._sign(f"{self.appid}\n{stamp}\n{nonce}\n{package}\n".encode()),
        }

    def app_prepay_id(self, order: PayOrder) -> str:
        if not self.app_appid:
            raise HTTPException(503, "微信 App 支付尚未配置")
        response = self._order_request("app", order, {}, appid=self.app_appid)
        ident = response.get("prepay_id")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", ident):
            raise WechatError()
        return ident

    def app_params(self, prepay_id: str) -> dict:
        stamp, nonce = str(int(time.time())), secrets.token_hex(16)
        return {
            "appId": self.app_appid,
            "partnerId": self.mchid,
            "prepayId": prepay_id,
            "packageValue": "Sign=WXPay",
            "nonceStr": nonce,
            "timeStamp": stamp,
            "sign": self._sign(f"{self.app_appid}\n{stamp}\n{nonce}\n{prepay_id}\n".encode()),
        }

    def _paid(self, data: dict) -> Notice:
        try:
            total = data["amount"]["total"]
            order_no = data["out_trade_no"]
            txn_id = data["transaction_id"]
            trade_type = data["trade_type"]
            expected_appid = self.app_appid if trade_type in APP_TRADE_TYPES else self.appid
            if (
                data["appid"] != expected_appid
                or data["mchid"] != self.mchid
                or trade_type not in TRADE_TYPES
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
        return Notice(order_no, txn_id, total, {"trade_type": trade_type, "currency": "CNY"})

    def verify(self, body: bytes, headers: Mapping[str, str]) -> Notice:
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

    def query(self, order_no: str, expected_trade_type: str = "") -> tuple[str, Notice | None]:
        path = f"/v3/pay/transactions/out-trade-no/{quote(order_no, safe='')}?mchid={self.mchid}"
        try:
            data = self._request("GET", path)
        except WechatError as exc:
            if exc.code in ("ORDER_NOT_EXIST", "ORDERNOTEXIST"):
                return "ABSENT", None
            raise
        expected_appid = (
            self.app_appid
            if expected_trade_type in APP_TRADE_TYPES
            else self.appid
            if expected_trade_type in WEB_TRADE_TYPES
            else ""
        )
        allowed_appids = {expected_appid} if expected_appid else {self.appid, self.app_appid} - {""}
        if (
            data.get("out_trade_no") != order_no
            or data.get("mchid") != self.mchid
            or data.get("appid") not in allowed_appids
        ):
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

    def refund(self, order: PayOrder, refund: PayRefund) -> str:
        """原路退款（微信支付 v3 退款接口）。受理成功后由支付底座记退款流水。"""
        data = self._request(
            "POST",
            "/v3/refund/domestic/refunds",
            {
                "out_trade_no": order.no,
                "out_refund_no": refund.no,
                "reason": refund.reason[:80] or "订单取消",
                "amount": {"refund": refund.amount_fen, "total": order.amount_fen, "currency": "CNY"},
            },
        )
        refund_id = data.get("refund_id")
        if (
            data.get("out_trade_no") != order.no
            or data.get("out_refund_no") != refund.no
            or not isinstance(refund_id, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", refund_id)
            or data.get("status") not in ("PROCESSING", "SUCCESS")
        ):
            raise WechatError()
        return refund_id
