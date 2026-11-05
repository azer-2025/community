"""hello MCP 契约测试：进程内连接服务，按 MCP 协议列工具、调工具。"""

from datetime import datetime, timedelta

import pytest
from mcp import Client

from hello.server import server
from hys.identity import Identity
from hys.testing import assert_ok, call

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def test_lists_tools():
    async with Client(server) as client:
        tools = await client.list_tools()
    assert sorted(t.name for t in tools.tools) == ["echo", "now", "whoami"]


async def test_echo_returns_text():
    async with Client(server) as client:
        result = await client.call_tool("echo", {"text": "你好"})
    assert assert_ok(result) == {"text": "你好"}


async def test_echo_requires_text():
    async with Client(server) as client:
        result = await client.call_tool("echo", {})
    assert result.is_error


async def test_now_is_beijing_time():
    async with Client(server) as client:
        result = await client.call_tool("now", {})
    data = assert_ok(result)
    assert data["timezone"] == "Asia/Shanghai"
    assert datetime.fromisoformat(data["now"]).utcoffset() == timedelta(hours=8)


async def test_whoami_reads_identity_from_context():
    who = Identity(agent="测试智能体", trace_id="t-1", user_id=7, household_id=3)
    assert assert_ok(await call(server, "whoami", identity=who)) == {
        "agent": "测试智能体",
        "trace_id": "t-1",
        "user_id": 7,
        "household_id": 3,
    }


async def test_whoami_without_gateway_is_error():
    result = await call(server, "whoami", identity=None)
    assert result.is_error
    assert "只能经网关调用" in result.content[0].text
