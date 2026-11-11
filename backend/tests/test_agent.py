"""智能体运行时：用假模型 + 进程内的测试 MCP 服务，测对话循环本身，不连 DeepSeek。"""

import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest
from mcp import Client
from mcp.server.mcpserver import Context, MCPServer
from sqlalchemy import select

from app.agent import chat
from app.agent.definition import AgentDef, load_agent
from app.agent.runtime import TRACE_KEY, TurnLimitError, model_tools, run_turn

pytestmark = pytest.mark.anyio

tool_server = MCPServer("test")


@tool_server.tool()
def now() -> dict:
    """返回当前北京时间。"""
    return {"ok": True, "data": {"now": datetime.now(timezone(timedelta(hours=8))).isoformat()}}


@tool_server.tool()
def trace(ctx: Context) -> dict:
    """返回调用时带的调用链编号。"""
    return {"ok": True, "data": (ctx.request_context.meta or {}).get(TRACE_KEY)}


@tool_server.tool()
def secret() -> dict:
    """测试智能体没有授权的工具。"""
    return {"ok": True, "data": "不该被调到"}


AGENT = AgentDef(key="t", name="测试", prompt="你是测试助手。", tools=("now",))


@pytest.fixture
def anyio_backend():
    return "asyncio"


def tool_call(name: str, arguments: str, call_id: str = "c1") -> dict:
    return {
        "role": "assistant",
        "content": "",
        "tool_calls": [{"id": call_id, "type": "function", "function": {"name": name, "arguments": arguments}}],
    }


class FakeModel:
    """按顺序吐出预设的回复，并记下每轮收到的消息和工具定义。"""

    def __init__(self, *replies: dict):
        self.replies = list(replies)
        self.seen: list[tuple[list, list]] = []

    async def __call__(self, messages, tools):
        self.seen.append((messages, tools))
        return self.replies.pop(0)


def test_load_hello_test_agent():
    agent = load_agent("hello-test")
    assert agent.tools == ("echo", "now")
    assert "now" in agent.prompt


def test_load_missing_agent():
    with pytest.raises(FileNotFoundError):
        load_agent("没有这个")


async def test_only_allowed_tools_given_to_model():
    async with Client(tool_server) as gateway:
        tools = await model_tools(AGENT, gateway)
    assert [t["function"]["name"] for t in tools] == ["now"]
    assert tools[0]["function"]["parameters"]["type"] == "object"


async def test_missing_tool_on_gateway_fails():
    agent = AgentDef(key="t", name="测试", prompt="", tools=("now", "nope"))
    async with Client(tool_server) as gateway:
        with pytest.raises(RuntimeError, match="nope"):
            await model_tools(agent, gateway)


async def test_tool_call_then_answer():
    model = FakeModel(tool_call("now", "{}"), {"role": "assistant", "content": "现在是下午三点。"})
    async with Client(tool_server) as gateway:
        reply = await run_turn(AGENT, [], "现在几点", gateway=gateway, complete=model)
    assert reply.text == "现在是下午三点。"
    assert [c.name for c in reply.tool_calls] == ["now"]
    # 第二轮模型收到了工具结果（统一返回格式），系统提示词在最前
    messages, _ = model.seen[1]
    assert messages[0]["role"] == "system" and messages[0]["content"].startswith("你是测试助手。\n\n现在是北京时间 ")
    assert messages[-1]["role"] == "tool" and messages[-1]["tool_call_id"] == "c1"
    assert json.loads(messages[-1]["content"])["ok"] is True
    # 历史不含系统提示词，可直接传给下一句
    assert [m["role"] for m in reply.history] == ["user", "assistant", "tool", "assistant"]


async def test_unauthorized_tool_not_executed():
    model = FakeModel(tool_call("secret", "{}"), {"role": "assistant", "content": "好的"})
    async with Client(tool_server) as gateway:
        reply = await run_turn(AGENT, [], "调 secret", gateway=gateway, complete=model)
    assert "没有授权" in reply.tool_calls[0].result
    assert "不该被调到" not in reply.tool_calls[0].result


async def test_bad_json_arguments_returned_to_model():
    model = FakeModel(tool_call("now", "{坏"), {"role": "assistant", "content": "好的"})
    async with Client(tool_server) as gateway:
        reply = await run_turn(AGENT, [], "几点", gateway=gateway, complete=model)
    assert "不是合法的 JSON" in reply.tool_calls[0].result


async def test_turn_limit():
    model = FakeModel(*[tool_call("now", "{}", f"c{i}") for i in range(20)])
    async with Client(tool_server) as gateway:
        with pytest.raises(TurnLimitError):
            await run_turn(AGENT, [], "一直调", gateway=gateway, complete=model)


async def test_one_trace_id_per_sentence():
    agent = AgentDef(key="t", name="测试", prompt="", tools=("now", "trace"))
    model = FakeModel(
        tool_call("trace", "{}", "c1"), tool_call("trace", "{}", "c2"), {"role": "assistant", "content": "好"}
    )
    async with Client(tool_server) as gateway:
        reply = await run_turn(agent, [], "查两次", gateway=gateway, complete=model)
        again = await run_turn(
            agent,
            [],
            "再说一句",
            gateway=gateway,
            complete=FakeModel(tool_call("trace", "{}"), {"role": "assistant", "content": "好"}),
        )
    seen = [json.loads(c.result)["data"] for c in reply.tool_calls]
    assert seen == [reply.trace_id, reply.trace_id]  # 一句话的工具调用共用一个调用链编号，经 _meta 传给网关
    assert len(reply.trace_id) == 16
    assert json.loads(again.tool_calls[0].result)["data"] == again.trace_id != reply.trace_id
    assert all(c.duration_ms >= 0 for c in reply.tool_calls)


async def test_chat_prints_each_step(monkeypatch, capsys):
    """A2-22：调试命令打印每次模型调用、工具调用（参数、结果、耗时）和整句汇总。"""

    @asynccontextmanager
    async def fake_gateway(resident_token=""):
        async with Client(tool_server) as client:
            yield client

    model = FakeModel(tool_call("now", "{}"), {"role": "assistant", "content": "现在是下午三点。"})
    monkeypatch.setattr(chat, "connect_gateway", fake_gateway)
    monkeypatch.setattr(chat, "load_agent", lambda key: AGENT)
    monkeypatch.setattr(chat.llm, "complete", lambda http, messages, tools: model(messages, tools))
    await chat.main("t", "现在几点", list_only=False, resident=None)
    out = capsys.readouterr().out
    assert "[模型] 第 1 次" in out and "→ 调用 now" in out
    assert "[工具] now {}" in out and '"ok": true' in out
    assert "[模型] 第 2 次" in out and "→ 答复" in out
    assert "测试：现在是下午三点。" in out
    assert "模型 2 次" in out and "工具 1 次" in out and "调用链" in out


async def test_chat_signs_resident_token(monkeypatch, capsys):
    from app.db import SessionLocal
    from app.models.houses import Resident
    from app.security import read_resident_token
    from app.seed import seed_if_empty

    with SessionLocal() as db:
        seed_if_empty(db)
        resident = db.scalars(select(Resident).order_by(Resident.id)).first()
    seen = {}

    @asynccontextmanager
    async def fake_gateway(resident_token=""):
        seen["token"] = resident_token
        async with Client(tool_server) as client:
            yield client

    monkeypatch.setattr(chat, "connect_gateway", fake_gateway)
    monkeypatch.setattr(chat, "load_agent", lambda key: AGENT)
    await chat.main("t", None, list_only=True, resident=resident.id)
    assert read_resident_token(seen["token"]) == (resident.id, resident.house_id)
    assert resident.name in capsys.readouterr().out


def test_system_message_tells_today_in_beijing():
    """模型不知道今天几号：系统提示词后面带上北京时间和星期，居民说「明天」才算得对。"""
    from datetime import UTC, datetime

    from app.agent.runtime import system_message

    m = system_message("你是测试助手。", datetime(2026, 11, 11, 17, 30, tzinfo=UTC))  # 北京时间 12 日 1:30
    assert m["content"] == "你是测试助手。\n\n现在是北京时间 2026-11-12 01:30，星期四。"
