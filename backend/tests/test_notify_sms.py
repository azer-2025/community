"""消息通知真发通道（A3-25、A3-28）：阿里云接口用 httpx.MockTransport 模拟，不连外网、不发真短信。

覆盖的点：配好通道才真发、没配就老实记「只记录」并写清缺什么、服务商报错记「发送失败」带错误码、
测试环境白名单、模板按 biz 找、正文按渠道字数上限截断、语音外呼走同一条路。
"""

import datetime
import json

import httpx
import pytest

from app.db import SessionLocal
from app.models.notify import NotifyMessage
from app.rules import notify as rules
from app.services import notify
from app.services import notify_providers as providers

ENDPOINT = "https://dysmsapi.test/"


@pytest.fixture
def db():
    with SessionLocal() as session:
        session.query(NotifyMessage).delete()
        session.commit()
        yield session


@pytest.fixture(autouse=True)
def config_ok(monkeypatch):
    """默认把通道配全（密钥是假的），各用例再按需要拆掉某一项。"""
    monkeypatch.setattr(providers.config, "SMS_PROVIDER", "aliyun")
    monkeypatch.setattr(providers.config, "ALIYUN_SMS_ENDPOINT", ENDPOINT)
    monkeypatch.setattr(providers.config, "ALIYUN_ACCESS_KEY_ID", "test-id")
    monkeypatch.setattr(providers.config, "ALIYUN_ACCESS_KEY_SECRET", "test-secret")
    monkeypatch.setattr(providers.config, "SMS_SIGN_NAME", "汉阳澍数字社区")
    monkeypatch.setattr(providers.config, "SMS_TEMPLATES", "shop=SMS_100,medication=SMS_200")
    monkeypatch.setattr(providers.config, "SMS_DEFAULT_TEMPLATE", "")
    monkeypatch.setattr(providers.config, "SMS_TEMPLATE_PARAM", "content")
    monkeypatch.setattr(providers.config, "SMS_TEST_WHITELIST", "")
    monkeypatch.setattr(providers.config, "VOICE_TTS_CODE", "TTS_100")
    monkeypatch.setattr(providers.config, "VOICE_CALLED_SHOW", "02712345678")
    monkeypatch.setattr(providers.config, "VOICE_TEMPLATE_PARAM", "content")


class Fake:
    """按调用次数依次返回预设响应（httpx.Response 或异常），并记下每次请求。"""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    def http(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self))


def ok_response() -> httpx.Response:
    return httpx.Response(200, json={"Code": "OK", "Message": "OK", "BizId": "biz-123", "RequestId": "r-1"})


def error_response(code="isv.SMS_SIGNATURE_ILLEGAL", message="签名不合法") -> httpx.Response:
    return httpx.Response(200, json={"Code": code, "Message": message, "RequestId": "r-2"})


def form_of(request: httpx.Request) -> dict[str, str]:
    return dict(httpx.QueryParams(request.content.decode()))


def test_signature_is_stable_and_order_independent():
    """签名只认参数内容：同样的参数换个顺序，签出来一样；少一个参数就不一样。"""
    params = {"Action": "SendSms", "Version": "2017-05-25", "PhoneNumbers": "13800000000"}
    a = providers.sign(params, "secret")
    b = providers.sign(dict(reversed(list(params.items()))), "secret")
    c = providers.sign({**params, "PhoneNumbers": "13900000000"}, "secret")
    assert a == b
    assert a != c
    assert isinstance(a, str) and len(a) > 0


def test_sms_sent_records_provider_and_receipt(db):
    fake = Fake(ok_response())
    (m,) = notify.send(
        db, biz="shop", title="门店日报", body="昨天 38 单", phone="13800000000", channels=("sms",), http=fake.http()
    )
    assert m.result == "sent"
    assert m.provider == "aliyun"
    assert m.provider_msg_id == "biz-123"
    assert m.template == "SMS_100"  # 按 biz 找到的模板
    assert m.cost_fen == 5
    assert m.reason == ""

    sent = form_of(fake.requests[0])
    assert sent["Action"] == "SendSms"
    assert sent["PhoneNumbers"] == "13800000000"
    assert sent["SignName"] == "汉阳澍数字社区"
    assert sent["TemplateCode"] == "SMS_100"
    assert "Signature" in sent
    assert json.loads(sent["TemplateParam"]) == {"content": "门店日报：昨天 38 单"}


def test_sms_provider_error_is_failed_with_code(db):
    (m,) = notify.send(
        db,
        biz="shop",
        title="门店日报",
        body="x",
        phone="13800000000",
        channels=("sms",),
        http=Fake(error_response()).http(),
    )
    assert m.result == "failed"
    assert "isv.SMS_SIGNATURE_ILLEGAL" in m.reason
    assert m.cost_fen == 0  # 没发出去不计费
    assert m.provider_msg_id == ""


def test_sms_transport_error_is_failed_not_raised(db):
    """连不上：不知道发出去没有，记失败。连不上属于「肯定没发出去」，会重试一次，所以备两次异常。"""
    err = httpx.ConnectError("不通", request=httpx.Request("POST", ENDPOINT))
    fake = Fake(err, httpx.ConnectError("还是不通", request=httpx.Request("POST", ENDPOINT)))
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("sms",), http=fake.http())
    assert m.result == "failed"
    assert "ConnectError" in m.reason
    assert len(fake.requests) == 2  # 重试过一次就不再试


def test_sms_without_channel_is_logged_with_reason(db, monkeypatch):
    monkeypatch.setattr(providers.config, "ALIYUN_ACCESS_KEY_ID", "")
    fake = Fake()
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("sms",), http=fake.http())
    assert m.result == "logged"
    assert m.reason == notify.NO_PROVIDER
    assert fake.requests == []  # 没配通道就不该发请求


def test_sms_without_template_is_logged(db, monkeypatch):
    monkeypatch.setattr(providers.config, "SMS_TEMPLATES", "")
    monkeypatch.setattr(providers.config, "SMS_DEFAULT_TEMPLATE", "")
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("sms",), http=Fake().http())
    assert m.result == "logged"
    assert m.reason == notify.NO_TEMPLATE


def test_sms_default_template_is_used_when_biz_has_none(db, monkeypatch):
    monkeypatch.setattr(providers.config, "SMS_DEFAULT_TEMPLATE", "SMS_999")
    fake = Fake(ok_response())
    (m,) = notify.send(db, biz="unknown", title="t", body="b", phone="13800000000", channels=("sms",), http=fake.http())
    assert m.template == "SMS_999"
    assert m.result == "sent"


def test_sms_whitelist_blocks_other_numbers(db, monkeypatch):
    """测试环境只发白名单（A3-25）：不在名单里的号码只记录，避免给真实居民发测试短信。"""
    monkeypatch.setattr(providers.config, "SMS_TEST_WHITELIST", "13900000000")
    fake = Fake()
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("sms",), http=fake.http())
    assert m.result == "logged"
    assert m.reason == notify.NOT_WHITELIST
    assert fake.requests == []


def test_sms_whitelisted_number_is_sent(db, monkeypatch):
    monkeypatch.setattr(providers.config, "SMS_TEST_WHITELIST", "13900000000, 13800000000")
    (m,) = notify.send(
        db, biz="shop", title="t", body="b", phone="13800000000", channels=("sms",), http=Fake(ok_response()).http()
    )
    assert m.result == "sent"


def test_sms_body_is_truncated_to_provider_limit(db):
    fake = Fake(ok_response())
    (m,) = notify.send(
        db,
        biz="shop",
        title="标题",
        body="长" * 1000,
        phone="13800000000",
        channels=("sms",),
        http=fake.http(),
    )
    content = json.loads(form_of(fake.requests[0])["TemplateParam"])["content"]
    assert len(content) == rules.SMS_MAX_CHARS
    assert content.endswith("…")
    assert m.body == "长" * 1000  # 库里存全文，发出去的是截断后的


def test_no_phone_is_logged(db):
    """员工档案里没手机号：不发，记「收件人没有手机号」，不报错。"""
    from app.models.staff import Staff

    staff = Staff(id=999001, name="无号员工", phone="")
    (m,) = notify.send(db, biz="shop", title="t", body="b", staff=staff, channels=("sms",), http=Fake().http())
    assert m.result == "logged"
    assert m.reason == notify.NO_PHONE


def test_voice_sent(db):
    fake = Fake(ok_response())
    (m,) = notify.send(
        db,
        biz="eldercare",
        title="跌倒告警",
        body="请马上联系",
        phone="13800000000",
        channels=("voice",),
        http=fake.http(),
    )
    assert m.result == "sent"
    assert m.cost_fen == 15
    sent = form_of(fake.requests[0])
    assert sent["Action"] == "SingleCallByTts"
    assert sent["TtsCode"] == "TTS_100"
    assert sent["CalledShowNumber"] == "02712345678"


def test_voice_without_config_is_logged(db, monkeypatch):
    monkeypatch.setattr(providers.config, "VOICE_TTS_CODE", "")
    (m,) = notify.send(
        db, biz="eldercare", title="t", body="b", phone="13800000000", channels=("voice",), http=Fake().http()
    )
    assert m.result == "logged"
    assert m.reason == notify.NO_VOICE


def test_wechat_stays_logged_until_openid_exists(db):
    """公众号模板消息要 openid，居民授权（A3-03）没做之前一律记没发出，不假装。"""
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("wechat",))
    assert m.result == "logged"
    assert m.reason == notify.NO_OPENID
    assert m.cost_fen == 0


def test_app_channel_needs_person_not_phone(db):
    with pytest.raises(ValueError, match="站内信只能发给居民或员工"):
        notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("app",))


def test_recipient_must_be_exactly_one(db):
    with pytest.raises(ValueError, match="收件人要且只能给一个"):
        notify.send(db, biz="shop", title="t", body="b")


def test_record_carries_a_comment_on_why_it_did_not_send(db):
    """「只记录」的行必须能回答「为什么没发」，否则运营方查不出该补哪一项。"""
    (m,) = notify.send(db, biz="shop", title="t", body="b", phone="13800000000", channels=("wechat",))
    assert m.reason
    assert m.result in {"logged", "failed", "sent"}
    assert isinstance(m.created_at, datetime.datetime)
