"""BE-13 内网边界、简报内容校验和缓存。"""

from collections import OrderedDict
from json import loads

import httpx
import pytest

from app import config
from app.rules import family_care as rules
from app.services import family_care_brief as brief
from app.timeutil import utcnow

CHOICES = brief.facts("reported", (1, 2), None, None)
SCOPE = (1, 10, "grant-version")
LOCAL_URL = "http://192.168.1.20:8000/v1/chat/completions"


@pytest.fixture(autouse=True)
def model(monkeypatch):
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_URL", LOCAL_URL)
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL", "community-model")
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_TOKEN", "")
    monkeypatch.setattr(brief, "_cache", OrderedDict())


def connected(monkeypatch, handler):
    requests = []

    def handle(request):
        requests.append(request)
        return handler(request)

    def client(**kwargs):
        assert kwargs == {"timeout": rules.BRIEF_MODEL_TIMEOUT_SECONDS, "trust_env": False, "follow_redirects": False}
        return httpx.Client(transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(brief, "Client", client)
    return requests


def result(content):
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def test_local_model_only_composes_authorized_facts_and_cache_is_scoped(monkeypatch):
    requests = connected(monkeypatch, lambda request: result("4,2"))
    now = utcnow()
    elapsed = 100.0
    monkeypatch.setattr(brief, "monotonic", lambda: elapsed)
    first = brief.build(SCOPE, CHOICES, now)
    assert first["local_compute"] and first["text"] == "今日服药已完成 1/2 次，今天收到了长辈的报平安。"
    assert brief.build(SCOPE, CHOICES, now) == first and len(requests) == 1
    assert brief.build((1, 11, "grant-version"), CHOICES, now) == first and len(requests) == 2
    elapsed += rules.BRIEF_CACHE_SECONDS
    assert brief.build(SCOPE, CHOICES, now) == first and len(requests) == 3
    payload = loads(requests[0].content)
    assert str(requests[0].url) == LOCAL_URL and payload["model"] == "community-model"
    assert all(phrase in payload["messages"][1]["content"] for group in CHOICES for phrase in group)


@pytest.mark.parametrize(
    "url",
    [
        "",
        "https://api.deepseek.com/v1/chat/completions",
        "http://8.8.8.8/v1/chat/completions",
        "http://169.254.169.254/v1/chat/completions",
        "http://internal-model/v1/chat/completions",
        "http://[2001:db8::1]/v1/chat/completions",
        "http://user@127.0.0.1/v1/chat/completions",
        "http://192.168.0.2/v1/chat/completions?redirect=1",
        "http://127.0.0.1/other",
    ],
)
def test_invalid_or_public_model_endpoint_never_connects(monkeypatch, url):
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_URL", url)
    requests = connected(monkeypatch, lambda request: pytest.fail("模型地址不应发起连接"))
    assert brief.build(SCOPE, CHOICES, utcnow())["local_compute"] is False
    assert requests == []


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(307, headers={"Location": "https://public.test/v1/chat/completions"}),
        httpx.Response(503),
        httpx.Response(200, content=b"invalid JSON"),
        result("1,2"),
        result("4,1,2"),
        result("今日没有异常。"),
    ],
)
def test_failed_or_unverifiable_model_falls_back_to_facts(monkeypatch, response):
    requests = connected(monkeypatch, lambda request: response)
    data = brief.build(SCOPE, CHOICES, utcnow())
    assert data["local_compute"] is False
    assert data["text"] == "长辈今天已报平安，今日计划服药 2 次，已完成 1 次。"
    assert len(requests) == 1


def test_timeout_fallback_retries_after_short_cache(monkeypatch):
    def timeout(request):
        raise httpx.ReadTimeout("local model timed out", request=request)

    requests = connected(monkeypatch, timeout)
    elapsed = 100.0
    monkeypatch.setattr(brief, "monotonic", lambda: elapsed)
    assert brief.build(SCOPE, CHOICES, utcnow())["local_compute"] is False
    assert brief.build(SCOPE, CHOICES, utcnow())["local_compute"] is False and len(requests) == 1
    elapsed += rules.BRIEF_RETRY_SECONDS
    assert brief.build(SCOPE, CHOICES, utcnow())["local_compute"] is False and len(requests) == 2
