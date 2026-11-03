"""网关骨架测试：健康检查、MCP 端点能握手。"""

import pytest
from mcp import Client
from starlette.testclient import TestClient

from gateway.server import server


def test_health_ok():
    with TestClient(server.streamable_http_app()) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "data": {"service": "hys-gateway"}}


@pytest.mark.anyio
@pytest.mark.parametrize("anyio_backend", ["asyncio"])
async def test_mcp_handshake(anyio_backend):
    async with Client(server) as client:
        tools = await client.list_tools()
    assert tools.tools == []  # 工具转发在 A2-16 加
