"""网关测试：健康检查、按工具名转发到下游服务（下游用进程内的 hello 服务）。"""

import pytest
from mcp import Client
from starlette.testclient import TestClient

from gateway import server as gateway
from hello.server import server as hello

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture(autouse=True)
def only_hello(monkeypatch):
    monkeypatch.setattr(gateway, "SERVICES", {"hello": hello})


def test_health_ok():
    with TestClient(gateway.create_app()) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "data": {"service": "hys-gateway", "services": ["hello"]}}


def test_parse_services():
    assert gateway.parse_services(" a=http://x/mcp , b=http://y/mcp ,") == {"a": "http://x/mcp", "b": "http://y/mcp"}
    assert gateway.parse_services("") == {}
    with pytest.raises(ValueError):
        gateway.parse_services("http://x/mcp")


async def test_lists_downstream_tools():
    async with Client(gateway.server) as client:
        tools = await client.list_tools()
    assert sorted(t.name for t in tools.tools) == ["echo", "now"]


async def test_forwards_call():
    async with Client(gateway.server) as client:
        result = await client.call_tool("echo", {"text": "经网关"})
    assert not result.is_error
    assert result.structured_content == {"ok": True, "data": {"text": "经网关"}}


async def test_unknown_tool_is_error():
    async with Client(gateway.server) as client:
        result = await client.call_tool("nope", {})
    assert result.is_error
    assert "没有这个工具" in result.content[0].text
