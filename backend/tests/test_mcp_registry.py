"""审计与计量 · MCP 服务：读工具清单、密钥走环境变量、接入 / 刷新 / 试调 / 移除接口。"""

import asyncio

import pytest
from fastapi.testclient import TestClient
from mcp import Client
from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

from app.main import app
from app.services import mcp_registry

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def admin():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}).json()["token"]
        yield c, {"Authorization": f"Bearer {token}"}


def list_specs(server: MCPServer) -> dict:
    async def run():
        async with Client(server) as client:
            return {t.name: mcp_registry.tool_spec(t) for t in (await client.list_tools()).tools}

    return asyncio.run(run())


def test_tool_spec_reads_title_params_and_risk():
    server = MCPServer("t")

    @server.tool(title="查天气", annotations=ToolAnnotations(read_only_hint=True))
    def weather(city: str, days: int = 1, tags: list[str] | None = None) -> dict:
        """查询城市天气。"""
        return {}

    @server.tool()
    def book(slot: str) -> dict:
        """预约。"""
        return {}

    @server.tool(meta={"risk": "trade"})
    def pay(amount: int) -> dict:
        """付款。"""
        return {}

    specs = list_specs(server)
    w = specs["weather"]
    assert (w["title"], w["description"], w["risk"]) == ("查天气", "查询城市天气。", "read")
    assert [(p["name"], p["type"], p["required"]) for p in w["params"]] == [
        ("city", "string", True),
        ("days", "integer", False),
        ("tags", "string[]", False),
    ]
    assert specs["book"]["risk"] == "write"  # 没标只读的一律按「写」，宁严勿松
    assert specs["book"]["title"] == ""
    assert specs["pay"]["risk"] == "trade"


def test_env_vars_resolved_at_connect_time_and_masked_in_errors(monkeypatch):
    url = "https://mcp.example.com/mcp?key=${DEMO_MCP_KEY}"
    headers = {"Authorization": "Bearer ${DEMO_MCP_TOKEN}"}
    assert mcp_registry.env_vars(url, headers) == ["DEMO_MCP_KEY", "DEMO_MCP_TOKEN"]

    monkeypatch.delenv("DEMO_MCP_KEY", raising=False)
    monkeypatch.setenv("DEMO_MCP_TOKEN", "tok")
    with pytest.raises(mcp_registry.McpError, match="环境变量没有配置：DEMO_MCP_KEY"):
        asyncio.run(mcp_registry.probe(url, headers))

    monkeypatch.setenv("DEMO_MCP_KEY", "s3cret-value")
    err = RuntimeError("GET https://mcp.example.com/mcp?key=s3cret-value failed")
    reason = mcp_registry._reason(ExceptionGroup("g", [err]), url, headers)
    assert "s3cret-value" not in reason
    assert "${DEMO_MCP_KEY}" in reason


def test_list_services_has_detail_and_stats(admin):
    client, h = admin
    services = {s["name"]: s for s in client.get("/api/platform/services", headers=h).json()}
    ticket = services["hys-ticket"]
    assert ticket["title"] == "报修工单" and ticket["kind"] == "builtin"
    create = next(t for t in ticket["tools"] if t["name"] == "create_ticket")
    assert create["title"] == "建报修单" and create["risk"] == "write"
    assert len(ticket["stats"]["daily"]) == 7
    assert ticket["stats"]["calls"] == sum(ticket["stats"]["by_tool"].values()) == sum(ticket["stats"]["daily"])
    amap = services["amap"]
    assert amap["env_vars"] == ["AMAP_MCP_KEY"] and not amap["enabled"]


FOUND = {
    "server_name": "demo",
    "instructions": "演示服务。",
    "tools": [
        {"name": "demo_read", "title": "读", "description": "", "risk": "read", "params": []},
        {"name": "demo_write", "title": "写", "description": "", "risk": "write", "params": []},
    ],
}


def test_create_try_and_delete_external(admin, monkeypatch):
    client, h = admin

    async def probe(url, headers):
        return FOUND

    async def call(url, headers, tool, arguments):
        return {"is_error": False, "structured": {"ok": True, "data": arguments}, "text": ""}

    monkeypatch.setattr(mcp_registry, "probe", probe)
    monkeypatch.setattr(mcp_registry, "call", call)
    body = {"url": "http://demo:9000/mcp", "name": "demo", "title": "演示服务", "category": "其他"}
    r = client.post("/api/platform/services", json=body, headers=h)
    assert r.status_code == 200, r.text
    s = r.json()
    assert (s["kind"], s["enabled"], s["summary"]) == ("external", False, "演示服务。")  # 接入后先停用

    again = client.post("/api/platform/services", json={**body, "name": "demo2"}, headers=h)
    assert again.status_code == 400 and "demo_read" in again.json()["detail"]  # 工具名全局唯一

    ok = client.post(
        f"/api/platform/services/{s['id']}/try", json={"tool": "demo_read", "arguments": {"x": 1}}, headers=h
    )
    assert ok.status_code == 200 and ok.json()["structured"]["data"] == {"x": 1}
    write = client.post(f"/api/platform/services/{s['id']}/try", json={"tool": "demo_write"}, headers=h)
    assert write.status_code == 400  # 写、交易类不在后台试调
    missing = client.post(f"/api/platform/services/{s['id']}/try", json={"tool": "nope"}, headers=h)
    assert missing.status_code == 404

    assert client.delete(f"/api/platform/services/{s['id']}", headers=h).status_code == 200


def test_create_rejects_bad_input_and_builtin_cannot_be_removed(admin):
    client, h = admin
    bad = {"url": "ftp://x", "name": "Bad Name", "title": "x", "category": "其他"}
    assert client.post("/api/platform/services", json=bad, headers=h).status_code == 422
    builtin = next(s for s in client.get("/api/platform/services", headers=h).json() if s["kind"] == "builtin")
    assert client.delete(f"/api/platform/services/{builtin['id']}", headers=h).status_code == 400


def test_probe_reports_unreachable_server(admin):
    client, h = admin
    r = client.post("/api/platform/services/probe", json={"url": "http://127.0.0.1:9/mcp"}, headers=h)
    assert r.status_code == 400 and r.json()["detail"].startswith("连不上 http://127.0.0.1:9/mcp")
