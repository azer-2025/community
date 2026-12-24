"""微信支付生产配置自检：只报告变量名和检查结果，不输出密钥内容。"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from . import config

WX_APPID = re.compile(r"wx[0-9a-fA-F]{16}")
MCHID = re.compile(r"[0-9]{6,32}")
CERT_SERIAL = re.compile(r"[a-fA-F0-9]{1,64}")
PUBLIC_KEY_ID = re.compile(r"PUB_KEY_ID_[0-9]+")
NOTIFY_PATH = "/api/payments/notify/wechat"


@dataclass(frozen=True)
class Check:
    name: str
    ok: bool
    detail: str


@dataclass(frozen=True)
class Report:
    checks: tuple[Check, ...]

    @property
    def ready(self) -> bool:
        return all(check.ok for check in self.checks)

    def render(self) -> str:
        lines = [f"{'PASS' if check.ok else 'FAIL'}  {check.name}: {check.detail}" for check in self.checks]
        errors = sum(not check.ok for check in self.checks)
        lines.append(f"RESULT  {'ready' if self.ready else f'{errors} check(s) failed'}")
        return "\n".join(lines)


def _match(value: str, pattern: re.Pattern[str]) -> bool:
    return bool(pattern.fullmatch(value))


def _private_key_ok(path: str) -> bool:
    try:
        key = serialization.load_pem_private_key(Path(path).read_bytes(), password=None)
    except (OSError, TypeError, ValueError):
        return False
    return isinstance(key, rsa.RSAPrivateKey) and key.key_size == 2048


def _public_key_ok(path: str) -> bool:
    try:
        key = serialization.load_pem_public_key(Path(path).read_bytes())
    except (OSError, TypeError, ValueError):
        return False
    return isinstance(key, rsa.RSAPublicKey) and key.key_size >= 2048


def _notify_url_ok(value: str) -> bool:
    url = urlsplit(value)
    host = (url.hostname or "").lower()
    return (
        url.scheme == "https"
        and bool(host)
        and host not in {"localhost", "127.0.0.1", "::1"}
        and url.username is None
        and url.password is None
        and not url.query
        and not url.fragment
        and url.path == NOTIFY_PATH
    )


def assess(settings=config) -> Report:
    checks = (
        Check("DEV_MODE", not settings.DEV_MODE, "require DEV_MODE=0"),
        Check(
            "WECHAT_PAY_ENABLED",
            getattr(settings, "PAYMENT_CHANNEL", "mock") == "wechat" or settings.WECHAT_PAY_PRINT_ENABLED,
            "require PAYMENT_CHANNEL=wechat for all businesses or WECHAT_PAY_PRINT_ENABLED=1 for print",
        ),
        Check("WECHAT_PAY_MCHID", _match(settings.WECHAT_PAY_MCHID, MCHID), "merchant ID format"),
        Check(
            "WECHAT_PAY_CERT_SERIAL", _match(settings.WECHAT_PAY_CERT_SERIAL, CERT_SERIAL), "certificate serial format"
        ),
        Check(
            "WECHAT_PAY_PRIVATE_KEY_FILE",
            _private_key_ok(settings.WECHAT_PAY_PRIVATE_KEY_FILE),
            "readable RSA 2048 merchant private key",
        ),
        Check(
            "WECHAT_PAY_PUBLIC_KEY_ID",
            _match(settings.WECHAT_PAY_PUBLIC_KEY_ID, PUBLIC_KEY_ID),
            "WeChat public key ID format",
        ),
        Check(
            "WECHAT_PAY_PUBLIC_KEY_FILE",
            _public_key_ok(settings.WECHAT_PAY_PUBLIC_KEY_FILE),
            "readable RSA WeChat public key",
        ),
        Check("WECHAT_PAY_APIV3_KEY", len(settings.WECHAT_PAY_APIV3_KEY.encode()) == 32, "32 bytes required"),
        Check("WECHAT_PAY_NOTIFY_URL", _notify_url_ok(settings.WECHAT_PAY_NOTIFY_URL), "valid HTTPS callback URL"),
        Check("WECHAT_PAY_APPID", _match(settings.WECHAT_PAY_APPID, WX_APPID), "official account AppID format"),
        Check("WECHAT_PAY_APP_SECRET", bool(settings.WECHAT_PAY_APP_SECRET), "official account secret configured"),
        Check("WECHAT_PAY_APP_APPID", _match(settings.WECHAT_PAY_APP_APPID, WX_APPID), "mobile app AppID format"),
        Check("RESIDENT_NATIVE_WEB_ENABLED", settings.RESIDENT_NATIVE_WEB_ENABLED, "Capacitor origins enabled"),
    )
    return Report(checks)


def main() -> int:
    report = assess()
    print(report.render())
    return 0 if report.ready else 1


if __name__ == "__main__":
    sys.exit(main())
