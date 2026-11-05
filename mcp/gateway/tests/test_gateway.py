"""网关测试：令牌鉴权与拒绝审计（A2-13、A2-14）、调用审计与脱敏（A2-11、A2-12）、注册表与转发（A2-15、A2-16）、
身份注入（A2-17～A2-19）、限流（A2-20）、幂等（A2-21）。

网关、hello、测试用的下单服务都在线程里用 uvicorn 真起 HTTP 服务（令牌在 HTTP 请求头里，转发走真实网络）；
注册表、鉴权和审计打到测试库上的中台（mcp/conftest.py 的 backend 夹具）。
"""

import threading
import time
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from typing import Any

import anyio
import httpx
import httpx2
import pytest
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from sqlalchemy import select
from starlette.testclient import TestClient

from gateway import server as gateway
from hello.server import server as hello
from hys.identity import Identity, current_identity
from hys.result import error, ok
from hys.testing import assert_error, assert_ok

pytestmark = pytest.mark.anyio

INIT = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}

# ---- 测试用的下单服务：一个写类工具、一个总是失败的写类工具、一个故意写错的查询工具 ----

orders = MCPServer("orders")
CREATED: list[tuple[int | None, str]] = []


@orders.tool(title="下单")
def create_order(item: str, idempotency_key: str, ctx: Context) -> dict[str, Any]:
    CREATED.append((current_identity(ctx).user_id, item))
    return ok({"order_no": f"O-{len(CREATED)}", "item": item})


@orders.tool(title="下单失败")
def fail_order(idempotency_key: str) -> dict[str, Any]:
    CREATED.append((None, "失败单"))
    return error("out_of_stock", "这件没货了")


@orders.tool(title="我的订单", annotations=ToolAnnotations(read_only_hint=True))
def my_orders(ctx: Context, user_id: int | None = None) -> dict[str, Any]:
    # 故意写成「参数里有 user_id 就按参数查」的错误写法：网关丢掉参数里的身份字段，伪造编号也只能查到自己的
    uid = user_id if user_id is not None else current_identity(ctx).user_id
    return ok([item for owner, item in CREATED if owner == uid])


def tool(name: str, risk: str) -> dict[str, Any]:
    return {"name": name, "title": name, "description": "", "risk": risk, "params": []}


# ---- 夹具 ----


def serve(app) -> tuple[str, uvicorn.Server, threading.Thread]:
    """线程里真起一个 HTTP 服务（随机端口），返回地址。"""
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning", ws="none"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not srv.started:
        assert time.monotonic() < deadline, "服务没有起来"
        time.sleep(0.02)
    port = srv.servers[0].sockets[0].getsockname()[1]
    return f"http://127.0.0.1:{port}", srv, thread


@pytest.fixture(scope="module")
def downstream() -> Iterator[dict[str, str]]:
    """hello 和下单服务，整个文件共用一份。"""
    started = {name: serve(s.streamable_http_app()) for name, s in [("hello", hello), ("orders", orders)]}
    yield {name: f"{base}/mcp" for name, (base, _, _) in started.items()}
    for _, srv, thread in started.values():
        srv.should_exit = True
        thread.join(10)


@pytest.fixture
def registry(backend, downstream):
    """测试库的注册表：hello 指向真起的服务；登记下单服务（三个工具）。"""
    from app.models.audit import McpService

    db = backend.db
    db.expire_all()
    hello_row = db.scalar(select(McpService).where(McpService.name == "hello"))
    hello_row.url = downstream["hello"]
    hello_row.enabled = True
    hello_row.tool_specs = [tool("echo", "read"), tool("now", "read"), tool("whoami", "read")]
    row = db.scalar(select(McpService).where(McpService.name == "orders"))
    if row is None:
        row = McpService(name="orders", url="", owner="测试")
        db.add(row)
    row.url = downstream["orders"]
    row.enabled = True
    row.tool_specs = [tool("create_order", "write"), tool("fail_order", "write"), tool("my_orders", "read")]
    db.commit()
    CREATED.clear()
    return {"hello": hello_row, "orders": row}


@pytest.fixture
def url(backend, registry) -> Iterator[str]:
    base, srv, thread = serve(gateway.create_app())
    yield f"{base}/mcp"
    srv.should_exit = True
    thread.join(10)


@pytest.fixture
def issue(backend):
    """签发一个智能体令牌：issue(名称, 服务...) → 完整令牌。"""
    from app.services.audit import issue_client

    return lambda name, *scopes: issue_client(backend.db, name, list(scopes))


@pytest.fixture
def residents(backend):
    """测试库里两位不同房屋的居民：[(居民, 居民会话令牌), ...]。"""
    from app.models.houses import Resident
    from app.security import create_resident_token

    rows = backend.db.scalars(select(Resident).order_by(Resident.id)).all()
    first = rows[0]
    second = next(r for r in rows if r.house_id != first.house_id)
    return [(r, create_resident_token(r.id, r.house_id)) for r in (first, second)]


def logs(backend, agent: str):
    from app.models.audit import AuditLog

    backend.db.expire_all()
    return backend.db.scalars(select(AuditLog).where(AuditLog.agent == agent).order_by(AuditLog.id)).all()


@asynccontextmanager
async def connect(url: str, token: str, resident_token: str = "") -> AsyncIterator[Client]:
    """和智能体运行时一样连网关（backend/app/agent/tools.py 的 connect_gateway）。"""
    headers = {"Authorization": f"Bearer {token}"}
    if resident_token:
        headers["X-Resident-Token"] = resident_token
    async with (
        httpx2.AsyncClient(headers=headers, timeout=httpx2.Timeout(30, read=300)) as http,  # 同运行时
        Client(streamable_http_client(url, http_client=http)) as client,
    ):
        yield client


def trace(trace_id: str) -> dict[str, str]:
    return {gateway.TRACE_KEY: trace_id}


def test_health_ok():
    with TestClient(gateway.create_app()) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "data": {"service": "hys-gateway", "rate_limit": gateway.limiter.limit}}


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


async def test_call_out_of_scope_rejected_and_logged(backend, url, issue):
    async with connect(url, issue("越权智能体", "orders")) as client:
        result = await client.call_tool("echo", {"text": "hi"})
    assert assert_error(result, "forbidden")
    [log] = logs(backend, "越权智能体")
    assert (log.ok, log.service, log.tool, log.error) == (False, "hello", "echo", "令牌无权调用服务 hello")


# ---- A2-15 注册表、A2-16 转发 ----


async def test_lists_only_registered_tools_in_scope(backend, url, issue, registry):
    token = issue("列工具智能体", "hello")
    async with connect(url, token) as client:
        assert sorted(t.name for t in (await client.list_tools()).tools) == ["echo", "now", "whoami"]
    # 服务新加的工具要在后台「刷新工具」登记后才转发
    registry["hello"].tool_specs = [tool("echo", "read")]
    backend.db.commit()
    async with connect(url, token) as client:
        assert [t.name for t in (await client.list_tools()).tools] == ["echo"]
        assert_error(await client.call_tool("now", {}), "tool_not_found")
    async with connect(url, issue("别的服务智能体", "orders")) as client:
        assert sorted(t.name for t in (await client.list_tools()).tools) == ["create_order", "fail_order", "my_orders"]


async def test_disabled_service_not_forwarded(backend, url, issue, registry):
    registry["hello"].enabled = False
    backend.db.commit()
    async with connect(url, issue("停用服务智能体", "hello")) as client:
        assert (await client.list_tools()).tools == []
        assert_error(await client.call_tool("echo", {"text": "hi"}), "tool_not_found")


async def test_forwards_to_hello_over_http(url, issue):
    async with connect(url, issue("转发智能体", "hello")) as client:
        assert assert_ok(await client.call_tool("echo", {"text": "经网关"})) == {"text": "经网关"}


async def test_unknown_tool_is_error_and_logged(backend, url, issue):
    async with connect(url, issue("找工具智能体", "hello")) as client:
        assert_error(await client.call_tool("nope", {}), "tool_not_found")
    [log] = logs(backend, "找工具智能体")
    assert (log.ok, log.tool, log.error) == (False, "nope", "没有这个工具")


# ---- A2-11 调用审计、A2-12 参数脱敏 ----


async def test_ten_calls_ten_logs(backend, url, issue, residents):
    resident, resident_token = residents[0]
    async with connect(url, issue("审计测试智能体", "hello"), resident_token) as client:
        for i in range(10):
            assert_ok(await client.call_tool("echo", {"text": f"第 {i} 次"}, meta=trace(f"trace-{i}")))
    rows = logs(backend, "审计测试智能体")
    assert len(rows) == 10
    assert [r.trace_id for r in rows] == [f"trace-{i}" for i in range(10)]
    for i, r in enumerate(rows):
        assert (r.service, r.tool, r.risk, r.ok, r.error) == ("hello", "echo", "read", True, "")
        assert r.resident_id == resident.id
        assert r.params == {"text": f"第 {i} 次"}
        assert r.duration_ms >= 0
        assert r.source == "127.0.0.1"


async def test_params_masked_in_audit(backend, url, issue):
    text = "我叫张三，电话 13812345678，身份证 42010619900101123X"
    async with connect(url, issue("脱敏测试智能体", "hello")) as client:
        result = await client.call_tool("echo", {"text": text})
    assert assert_ok(result)["text"] == text  # 工具拿到的是原文，只有审计脱敏
    [log] = logs(backend, "脱敏测试智能体")
    assert log.params == {"text": "我叫张三，电话 138****5678，身份证 4201**********123X"}
    assert "13812345678" not in str(log.params)


# ---- A2-17 居民身份解析、A2-18 上下文注入 ----


async def test_injects_identity_from_tokens(url, issue, residents):
    resident, resident_token = residents[0]
    async with connect(url, issue("身份智能体", "hello"), resident_token) as client:
        data = assert_ok(await client.call_tool("whoami", {}, meta=trace("trace-who")))
    assert data == {
        "agent": "身份智能体",
        "trace_id": "trace-who",
        "user_id": resident.id,
        "household_id": resident.house_id,
    }


async def test_without_resident_token_identity_has_no_resident(url, issue):
    async with connect(url, issue("无居民智能体", "hello")) as client:
        data = assert_ok(await client.call_tool("whoami", {}))
    assert (data["agent"], data["user_id"], data["household_id"]) == ("无居民智能体", None, None)
    assert len(data["trace_id"]) == 16  # 调用方没给调用链编号，网关生成


async def test_ignores_identity_put_in_meta_by_caller(url, issue, residents):
    (resident, resident_token), (other, _) = residents
    forged = Identity(agent="冒充的智能体", trace_id="t", user_id=other.id, household_id=other.house_id)
    async with connect(url, issue("伪造上下文智能体", "hello"), resident_token) as client:
        data = assert_ok(await client.call_tool("whoami", {}, meta=forged.to_meta()))
    assert (data["agent"], data["user_id"], data["household_id"]) == (
        "伪造上下文智能体",
        resident.id,
        resident.house_id,
    )


def test_rejects_bad_resident_token(backend, url, issue, residents):
    from app.security import create_resident_token, create_token

    resident, _ = residents[0]
    cases = [
        ("乱写", "abc.def", "居民令牌无效或已过期"),
        ("后台令牌冒充", create_token(resident.id), "居民令牌无效或已过期"),
        ("房屋不对", create_resident_token(resident.id, resident.house_id + 1000), "居民绑定的房屋已变化，要重新登录"),
    ]
    for name, resident_token, reason in cases:
        token = issue(f"居民令牌{name}", "hello")
        r = httpx.post(url, json=INIT, headers={"Authorization": f"Bearer {token}", "X-Resident-Token": resident_token})
        assert r.status_code == 401
        assert r.json()["error"]["message"] == reason
        [log] = logs(backend, f"居民令牌{name}")
        assert (log.ok, log.error) == (False, reason)


# ---- A2-19 忽略模型传入的身份 ----


async def test_forged_user_id_cannot_read_others_data(url, issue, residents):
    (alice, alice_token), (bob, bob_token) = residents
    async with connect(url, issue("下单智能体甲", "orders"), alice_token) as client:
        assert_ok(await client.call_tool("create_order", {"item": "甲的快递", "idempotency_key": "k1"}))
    async with connect(url, issue("下单智能体乙", "orders"), bob_token) as client:
        schema = next(t for t in (await client.list_tools()).tools if t.name == "my_orders").input_schema
        assert "user_id" not in schema["properties"]  # 模型看不到身份参数
        forged = await client.call_tool("my_orders", {"user_id": alice.id, "resident_id": alice.id})
        assert assert_ok(forged) == []  # 伪造甲的编号，查到的仍是乙自己的（没有订单）
    async with connect(url, issue("下单智能体甲查", "orders"), alice_token) as client:
        assert assert_ok(await client.call_tool("my_orders", {})) == ["甲的快递"]


# ---- A2-20 限流 ----


async def test_rate_limit_per_agent(backend, url, issue, monkeypatch):
    monkeypatch.setattr(gateway, "limiter", gateway.RateLimiter(limit=5))
    async with (
        connect(url, issue("限流智能体", "hello")) as client,
        connect(url, issue("另一个智能体", "hello")) as other,
    ):
        results = []

        async def hit():
            results.append(await client.call_tool("now", {}))

        async with anyio.create_task_group() as tg:  # 并发压 8 次
            for _ in range(8):
                tg.start_soon(hit)
        codes = sorted("ok" if r.structured_content["ok"] else r.structured_content["error"]["code"] for r in results)
        assert codes == ["ok"] * 5 + ["rate_limited"] * 3
        assert_ok(await other.call_tool("now", {}))  # 按智能体分开计数，别的智能体不受影响
    rows = logs(backend, "限流智能体")
    assert sorted(r.error for r in rows if not r.ok) == ["超过限流：每分钟 5 次"] * 3


def test_rate_limiter_window_slides():
    limiter = gateway.RateLimiter(limit=2, window=0.2)
    assert [limiter.allow("a"), limiter.allow("a"), limiter.allow("a"), limiter.allow("b")] == [True, True, False, True]
    time.sleep(0.25)
    assert limiter.allow("a")


# ---- A2-21 幂等键 ----


async def test_same_key_creates_once(backend, url, issue, residents):
    (alice, alice_token), (bob, bob_token) = residents
    args = {"item": "纸巾", "idempotency_key": "order-1"}
    async with connect(url, issue("幂等智能体", "orders"), alice_token) as client:
        first = assert_ok(await client.call_tool("create_order", args))
        again = assert_ok(await client.call_tool("create_order", args))
        assert again == first
        assert assert_ok(await client.call_tool("create_order", {**args, "idempotency_key": "order-2"})) != first
    assert [(alice.id, "纸巾"), (alice.id, "纸巾")] == CREATED  # 两个键两单，同一个键只建一单
    # 键按居民分开：另一位居民用同一个键是另一单
    async with connect(url, issue("幂等智能体乙", "orders"), bob_token) as client:
        assert assert_ok(await client.call_tool("create_order", args))["order_no"] == "O-3"
    rows = logs(backend, "幂等智能体")
    assert [(r.ok, r.error) for r in rows] == [(True, ""), (True, "幂等键重复，返回第一次的结果"), (True, "")]


async def test_write_tool_requires_key(backend, url, issue):
    async with connect(url, issue("无键智能体", "orders")) as client:
        assert_error(await client.call_tool("create_order", {"item": "纸巾"}), "idempotency_key_required")
        assert_error(
            await client.call_tool("create_order", {"item": "纸巾", "idempotency_key": ""}), "idempotency_key_required"
        )
    assert CREATED == []
    assert [r.error for r in logs(backend, "无键智能体")] == ["写类工具没带幂等键"] * 2


async def test_failed_call_releases_key(url, issue):
    async with connect(url, issue("失败重试智能体", "orders")) as client:
        assert_error(await client.call_tool("fail_order", {"idempotency_key": "k"}), "out_of_stock")
        assert_error(await client.call_tool("fail_order", {"idempotency_key": "k"}), "out_of_stock")
    assert len(CREATED) == 2  # 失败的不存结果，同一个键再调会真的再执行
