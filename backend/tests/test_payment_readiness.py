from types import SimpleNamespace

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.payment_readiness import assess


def settings(tmp_path):
    merchant = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    platform = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_file = tmp_path / "merchant.pem"
    private_file.write_bytes(
        merchant.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    public_file = tmp_path / "platform.pem"
    public_file.write_bytes(
        platform.public_key().public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo,
        )
    )
    return SimpleNamespace(
        DEV_MODE=False,
        PAYMENT_CHANNEL="mock",
        WECHAT_PAY_PRINT_ENABLED=True,
        WECHAT_PAY_MCHID="1900000001",
        WECHAT_PAY_CERT_SERIAL="ABC123",
        WECHAT_PAY_PRIVATE_KEY_FILE=str(private_file),
        WECHAT_PAY_PUBLIC_KEY_ID="PUB_KEY_ID_1",
        WECHAT_PAY_PUBLIC_KEY_FILE=str(public_file),
        WECHAT_PAY_APIV3_KEY="a" * 32,
        WECHAT_PAY_NOTIFY_URL="https://community.example.com/api/payments/notify/wechat",
        WECHAT_PAY_APPID="wx0000000000000001",
        WECHAT_PAY_APP_SECRET="application-secret-value",
        WECHAT_PAY_APP_APPID="wx0000000000000002",
        RESIDENT_NATIVE_WEB_ENABLED=True,
    )


def test_payment_readiness_ready_without_leaking_secrets(tmp_path):
    values = settings(tmp_path)
    report = assess(values)

    assert report.ready
    output = report.render()
    assert "WECHAT_PAY_APPID" in output
    assert "WECHAT_PAY_APP_APPID" in output
    assert values.WECHAT_PAY_APP_SECRET not in output
    assert values.WECHAT_PAY_APIV3_KEY not in output
    assert "PRIVATE KEY" not in output


def test_payment_readiness_reports_missing_and_invalid_config(tmp_path):
    values = settings(tmp_path)
    values.DEV_MODE = True
    values.WECHAT_PAY_PRINT_ENABLED = False
    values.WECHAT_PAY_APIV3_KEY = "too-short"
    values.WECHAT_PAY_NOTIFY_URL = "http://localhost/api/payments/notify/wechat"
    values.WECHAT_PAY_PRIVATE_KEY_FILE = str(tmp_path / "missing.pem")

    report = assess(values)
    failed = {check.name for check in report.checks if not check.ok}

    assert not report.ready
    assert {
        "DEV_MODE",
        "WECHAT_PAY_ENABLED",
        "WECHAT_PAY_APIV3_KEY",
        "WECHAT_PAY_NOTIFY_URL",
        "WECHAT_PAY_PRIVATE_KEY_FILE",
    } <= failed
    assert values.WECHAT_PAY_APP_SECRET not in report.render()


def test_payment_readiness_global_wechat_does_not_require_print_switch(tmp_path):
    values = settings(tmp_path)
    values.PAYMENT_CHANNEL = "wechat"
    values.WECHAT_PAY_PRINT_ENABLED = False

    assert assess(values).ready
