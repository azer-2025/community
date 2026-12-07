"""开发模式的登录白名单（D-252）：联调居民手机号自动可用，陌生号码仍然被拦。"""

from app import config


def test_fixture_phones_are_included():
    # fixtures/data.toml 里的三个联调居民
    assert "19900090001" in config.RESIDENT_LOGIN_DEMO_PHONES
    assert "19900090002" in config.RESIDENT_LOGIN_DEMO_PHONES
    assert "19900090004" in config.RESIDENT_LOGIN_DEMO_PHONES


def test_stranger_phone_still_blocked():
    assert "13000000000" not in config.RESIDENT_LOGIN_DEMO_PHONES
