"""智能体运行时：用假模型 + 进程内的测试 MCP 服务，测对话循环本身，不连 DeepSeek。"""

import json
from datetime import datetime, timedelta, timezone

import pytest
from mcp import Client
from mcp.server.mcpserver import MCPServer

from app.agent.definition import AgentDef, load_agent
from app.agent.runtime import TurnLimitError, model_tools, run_turn

pytestmark = pytest.mark.anyio

tool_server = MCPServer("test")


@tool_server.tool()
def now() -> dict:
    """返回当前北京时间。"""
    return {"ok": True, "data": {"now": datetime.now(timezone(timedelta(hours=8))).isoformat()}}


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
    assert messages[0] == {"role": "system", "content": "你是测试助手。"}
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
