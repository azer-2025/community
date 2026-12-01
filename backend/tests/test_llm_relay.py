"""推理模型中转（OpenAI 兼容）：Responses API 和 Chat Completions 两种协议都按上层约定收发。

上层（agent/runtime.py、各服务 _complete）只认 chat 格式的 messages / tools / assistant 消息；
这里用 MockTransport 假装中转，不连外网、不真调模型。
"""

import asyncio
import json

import httpx
import pytest

from app import config
from app.agent import llm

BASE = "http://relay.test/v1"
MODEL = "registered/DeepSeek-V4.1-Flash-1017"
TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "create_ticket",
            "description": "居民报修建单",
            "parameters": {"type": "object", "properties": {"title": {"type": "string"}}},
        },
    }
]


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def relay(monkeypatch):
    """把中转地址/密钥/模型换成假的，协议由每个用例指定。"""
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(llm, "DEEPSEEK_BASE_URL", BASE)
    monkeypatch.setattr(llm, "DEEPSEEK_MODEL", MODEL)
    return monkeypatch


def client(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def test_chat_protocol_sends_and_returns_as_is(relay):
    relay.setattr(config, "AI_PROTOCOL", "chat")
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer test-key"
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "好的"}}]})

    messages = [{"role": "system", "content": "你是管家"}, {"role": "user", "content": "水龙头漏水"}]
    reply = run(llm.complete(client(handler), messages, TOOLS))

    assert reply == {"role": "assistant", "content": "好的"}
    assert seen[0]["model"] == MODEL
    assert seen[0]["messages"] == messages
    assert seen[0]["tools"] == TOOLS  # chat 协议的工具体定义原样发


def test_responses_protocol_converts_request_and_reply(relay):
    relay.setattr(config, "AI_PROTOCOL", "responses")
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/responses"
        seen.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "output": [
                    {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "我先看看"}]},
                    {
                        "type": "function_call",
                        "call_id": "call_1",
                        "id": "fc_1",
                        "name": "create_ticket",
                        "arguments": '{"title":"水龙头漏水"}',
                    },
                ]
            },
        )

    messages = [{"role": "system", "content": "你是管家"}, {"role": "user", "content": "水龙头漏水"}]
    reply = run(llm.complete(client(handler), messages, TOOLS))

    body = seen[0]
    assert body["model"] == MODEL
    assert body["instructions"] == "你是管家"
    assert body["input"] == [{"role": "user", "content": "水龙头漏水"}]
    # 工具定义转成 Responses API 的扁平格式（没有嵌套的 function）
    assert body["tools"] == [
        {
            "type": "function",
            "name": "create_ticket",
            "description": "居民报修建单",
            "parameters": {"type": "object", "properties": {"title": {"type": "string"}}},
        }
    ]
    # output 转回 chat 格式的 assistant 消息，运行时直接用
    assert reply == {
        "role": "assistant",
        "content": "我先看看",
        "tool_calls": [
            {
                "id": "call_1",
                "type": "function",
                "function": {"name": "create_ticket", "arguments": '{"title":"水龙头漏水"}'},
            }
        ],
    }


def test_responses_protocol_converts_tool_history(relay):
    relay.setattr(config, "AI_PROTOCOL", "responses")
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return httpx.Response(
            200, json={"output": [{"type": "message", "content": [{"type": "output_text", "text": "好"}]}]}
        )

    messages = [
        {"role": "system", "content": "你是管家"},
        {"role": "user", "content": "厨房漏水"},
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": "call_1",
                    "type": "function",
                    "function": {"name": "create_ticket", "arguments": '{"title":"厨房漏水"}'},
                }
            ],
        },
        {"role": "tool", "tool_call_id": "call_1", "content": '{"ok": true, "data": {"ticket_no": "T001"}}'},
    ]
    run(llm.complete(client(handler), messages, []))

    assert seen[0]["input"] == [
        {"role": "user", "content": "厨房漏水"},
        {"type": "function_call", "call_id": "call_1", "name": "create_ticket", "arguments": '{"title":"厨房漏水"}'},
        {"type": "function_call_output", "call_id": "call_1", "output": '{"ok": true, "data": {"ticket_no": "T001"}}'},
    ]


def test_wrong_protocol_falls_back(relay):
    relay.setattr(config, "AI_PROTOCOL", "responses")
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        if request.url.path == "/v1/responses":
            return httpx.Response(404, json={"error": "not found"})
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "走了 chat"}}]})

    reply = run(llm.complete(client(handler), [{"role": "user", "content": "你好"}], []))

    assert paths == ["/v1/responses", "/v1/chat/completions"]
    assert reply["content"] == "走了 chat"


def test_both_protocols_fail_with_reasons(relay):
    relay.setattr(config, "AI_PROTOCOL", "responses")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"error": "not found"})

    with pytest.raises(RuntimeError) as e:
        run(llm.complete(client(handler), [{"role": "user", "content": "你好"}], []))
    assert "两种协议都调不通" in str(e.value)
    assert "404" in str(e.value)


def test_http_error_is_raised(relay):
    relay.setattr(config, "AI_PROTOCOL", "chat")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="boom")

    with pytest.raises(httpx.HTTPStatusError):
        run(llm.complete(client(handler), [{"role": "user", "content": "你好"}], []))


def test_missing_key_raises(relay):
    relay.setattr(llm, "DEEPSEEK_API_KEY", "")

    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover - 不该发请求
        raise AssertionError("没配密钥不该发请求")

    with pytest.raises(RuntimeError) as e:
        run(llm.complete(client(handler), [{"role": "user", "content": "你好"}], []))
    assert "AI_API_KEY" in str(e.value)
