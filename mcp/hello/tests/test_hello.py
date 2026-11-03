"""hello MCP 契约测试：进程内连接服务，按 MCP 协议列工具、调工具。"""

from datetime import datetime, timedelta

import pytest
from mcp import Client

from hello.server import server

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def test_lists_two_tools():
    async with Client(server) as client:
        tools = await client.list_tools()
    assert sorted(t.name for t in tools.tools) == ["echo", "now"]


async def test_echo_returns_text():
    async with Client(server) as client:
        result = await client.call_tool("echo", {"text": "你好"})
    assert not result.is_error
    assert result.structured_content == {"ok": True, "data": {"text": "你好"}}


async def test_echo_requires_text():
    async with Client(server) as client:
        result = await client.call_tool("echo", {})
    assert result.is_error


async def test_now_is_beijing_time():
    async with Client(server) as client:
        result = await client.call_tool("now", {})
    assert result.structured_content["ok"] is True
    data = result.structured_content["data"]
    assert data["timezone"] == "Asia/Shanghai"
    assert datetime.fromisoformat(data["now"]).utcoffset() == timedelta(hours=8)
