"""商户令牌（D-201，Issue #125）：签发与校验、过期、和后台、居民令牌互相冒充不了。

接口层的隔离（三种令牌互相调接口都返回 401）由商户端的 tests/test_merchant_isolation.py 覆盖。
"""

from app import security


def test_round_trip():
    token = security.create_merchant_token(42)
    assert security.read_merchant_token(token) == 42
    assert security.read_merchant_token(token[:-2] + "xx") is None  # 改了签名
    assert security.read_merchant_token("abc") is None


def test_expired(monkeypatch):
    monkeypatch.setattr(security, "MERCHANT_TOKEN_TTL_HOURS", -1)
    assert security.read_merchant_token(security.create_merchant_token(42)) is None


def test_not_interchangeable():
    merchant = security.create_merchant_token(1)
    assert security.read_token(merchant) is None
    assert security.read_resident_token(merchant) is None
    assert security.read_merchant_token(security.create_token(1, 1)) is None
    assert security.read_merchant_token(security.create_resident_token(1, 1)) is None
