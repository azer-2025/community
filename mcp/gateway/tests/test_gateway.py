"""网关测试：健康检查、令牌鉴权（A2-13）、拒绝也记审计（A2-14）、调用审计（A2-11）、参数脱敏（A2-12）。

网关在线程里用 uvicorn 真起一个 HTTP 服务（令牌在 HTTP 请求头里），下游是进程内的 hello 服务，
鉴权和审计打到测试库上的中台（mcp/conftest.py 的 backend 夹具）。
"""

import threading
import time
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager

import httpx
import httpx2
import pytest
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from sqlalchemy import select
from starlette.testclient import TestClient

from gateway import server as gateway
from hello.server import server as hello
from hys.identity import Identity

pytestmark = pytest.mark.anyio

INIT = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}


@pytest.fixture(autouse=True)
def only_hello(monkeypatch):
    monkeypatch.setattr(gateway, "SERVICES", {"hello": hello})


@pytest.fixture
def url(backend) -> Iterator[str]:
    """真起一个网关 HTTP 服务（随机端口），测试结束关掉。"""
    srv = uvicorn.Server(uvicorn.Config(gateway.create_app(), host="127.0.0.1", port=0, log_level="warning", ws="none"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not srv.started:
        assert time.monotonic() < deadline, "网关没有起来"
        time.sleep(0.02)
    port = srv.servers[0].sockets[0].getsockname()[1]
    yield f"http://127.0.0.1:{port}/mcp"
    srv.should_exit = True
    thread.join(10)


@pytest.fixture
def issue(backend):
    """签发一个智能体令牌：issue(名称, 服务...) → 完整令牌。"""
    from app.services.audit import issue_client

    return lambda name, *scopes: issue_client(backend.db, name, list(scopes))


def logs(backend, agent: str):
    from app.models.audit import AuditLog

    backend.db.expire_all()
    return backend.db.scalars(select(AuditLog).where(AuditLog.agent == agent).order_by(AuditLog.id)).all()


@asynccontextmanager
async def connect(url: str, token: str) -> AsyncIterator[Client]:
    """和智能体运行时一样连网关（backend/app/agent/tools.py 的 connect_gateway）。"""
    async with (
        httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}) as http,
        Client(streamable_http_client(url, http_client=http)) as client,
    ):
        yield client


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


# ---- A2-13 令牌鉴权、A2-14 拒绝也写审计 ----


def test_rejects_missing_and_invalid_token(backend, url):
    from app.models.audit import AuditLog

    before = backend.db.scalar(select(AuditLog.id).order_by(AuditLog.id.desc()).limit(1)) or 0
    for headers in ({}, {"Authorization": "Bearer hys_not-a-real-token"}, {"Authorization": "Basic x"}):
        r = httpx.post(url, json=INIT, headers=headers)
        assert r.status_code == 401
        assert r.json()["ok"] is False
    backend.db.expire_all()
    rejected = backend.db.scalars(select(AuditLog).where(AuditLog.id > before).order_by(AuditLog.id)).all()
    assert [a.error for a in rejected] == ["没有带令牌", "令牌无效（hys_not-a-…）", "没有带令牌"]
    assert all(not a.ok and a.source == "127.0.0.1" and a.agent == "" for a in rejected)


def test_rejects_disabled_agent(backend, url, issue):
    from app.models.audit import AgentClient

    token = issue("停用测试智能体", "hello")
    client = backend.db.scalar(select(AgentClient).where(AgentClient.name == "停用测试智能体"))
    client.enabled = False
    backend.db.commit()
    assert httpx.post(url, json=INIT, headers={"Authorization": f"Bearer {token}"}).status_code == 401
    [log] = logs(backend, "停用测试智能体")
    assert (log.ok, log.error, log.tool) == (False, "智能体已停用", "")


async def test_lists_only_tools_in_scope(url, issue):
    async with connect(url, issue("hello 智能体", "hello")) as client:
        assert sorted(t.name for t in (await client.list_tools()).tools) == ["echo", "now"]
    async with connect(url, issue("别的服务智能体", "hys-ticket")) as client:
        assert (await client.list_tools()).tools == []


async def test_call_out_of_scope_rejected_and_logged(backend, url, issue):
    async with connect(url, issue("越权智能体", "hys-ticket")) as client:
        result = await client.call_tool("echo", {"text": "hi"})
    assert result.is_error
    assert "无权调用" in result.content[0].text
    [log] = logs(backend, "越权智能体")
    assert (log.ok, log.service, log.tool, log.error) == (False, "hello", "echo", "令牌无权调用服务 hello")


# ---- A2-11 调用审计、A2-12 参数脱敏 ----


async def test_ten_calls_ten_logs(backend, url, issue, resident):
    async with connect(url, issue("审计测试智能体", "hello")) as client:
        for i in range(10):
            who = Identity(agent="审计测试智能体", trace_id=f"trace-{i}", user_id=resident.user_id)
            result = await client.call_tool("echo", {"text": f"第 {i} 次"}, meta=who.to_meta())
            assert not result.is_error
    rows = logs(backend, "审计测试智能体")
    assert len(rows) == 10
    assert [r.trace_id for r in rows] == [f"trace-{i}" for i in range(10)]
    for i, r in enumerate(rows):
        assert (r.service, r.tool, r.risk, r.ok, r.error) == ("hello", "echo", "read", True, "")
        assert r.resident_id == resident.user_id
        assert r.params == {"text": f"第 {i} 次"}
        assert r.duration_ms >= 0
        assert r.source == "127.0.0.1"


async def test_unknown_tool_is_error_and_logged(backend, url, issue):
    async with connect(url, issue("找工具智能体", "hello")) as client:
        result = await client.call_tool("nope", {})
    assert result.is_error
    assert "没有这个工具" in result.content[0].text
    [log] = logs(backend, "找工具智能体")
    assert (log.ok, log.tool, log.error) == (False, "nope", "没有这个工具")


async def test_params_masked_in_audit(backend, url, issue):
    text = "我叫张三，电话 13812345678，身份证 42010619900101123X"
    async with connect(url, issue("脱敏测试智能体", "hello")) as client:
        result = await client.call_tool("echo", {"text": text})
    assert result.structured_content["data"]["text"] == text  # 工具拿到的是原文，只有审计脱敏
    [log] = logs(backend, "脱敏测试智能体")
    assert log.params == {"text": "我叫张三，电话 138****5678，身份证 4201**********123X"}
    assert "13812345678" not in str(log.params)
