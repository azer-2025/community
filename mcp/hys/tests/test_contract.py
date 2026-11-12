"""契约测试框架自测（A2-02、A2-03），也是写业务 MCP 契约测试的示例。

示例服务 `demo` 有三个工具，覆盖业务 MCP 的三种常见写法：从上下文取身份、调中台接口、业务失败返回 error。
"""

from typing import Any

import pytest
from mcp import Client
from mcp.server.mcpserver import Context, MCPServer
from mcp.types import CallToolResult, TextContent, ToolAnnotations

from hys import backend as backend_client  # 测试参数里的 backend 是夹具，模块换个名字
from hys.identity import Identity, current_identity
from hys.result import error, ok
from hys.testing import assert_error, assert_ok, call, problems

pytestmark = pytest.mark.anyio

demo = MCPServer("demo")
READ_ONLY = ToolAnnotations(read_only_hint=True)


@demo.tool(title="我是谁", annotations=READ_ONLY)
def whoami(ctx: Context) -> dict[str, Any]:
    """返回网关注入的身份。"""
    who = current_identity(ctx)
    return ok({"user_id": who.user_id, "household_id": who.household_id, "agent": who.agent})


@demo.tool(title="中台连通", annotations=READ_ONLY)
async def backend_ping(ctx: Context) -> dict[str, Any]:
    """调中台内部接口（只认服务令牌）。"""
    current_identity(ctx)
    async with backend_client.client() as http:
        r = await http.get("/api/internal/platform/ping")
    if r.status_code != 200:
        return error("backend_unavailable", f"中台暂时连不上（{r.status_code}）")
    return ok(r.json())


@demo.tool(title="查房号", annotations=READ_ONLY)
def find_room(room: str, ctx: Context) -> dict[str, Any]:
    """查不到时按业务失败返回。"""
    current_identity(ctx)
    return error("not_found", f"没有找到房号 {room}")


# ---- 身份注入 ----


async def test_identity_comes_from_gateway_meta(resident):
    data = assert_ok(await call(demo, "whoami", identity=resident))
    assert data == {"user_id": resident.user_id, "household_id": resident.household_id, "agent": "contract-test"}


async def test_identity_is_not_a_tool_parameter():
    async with Client(demo) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
    assert tools["whoami"].input_schema.get("properties", {}) == {}
    assert set(tools["find_room"].input_schema["properties"]) == {"room"}


async def test_call_without_identity_fails():
    result = await call(demo, "whoami", identity=None)
    assert result.is_error
    assert "只能经网关调用" in result.content[0].text


# ---- 测试库 ----


async def test_backend_runs_on_test_database(backend, resident):
    from app.models.houses import Resident

    assert backend.db.get(Resident, resident.user_id).house_id == resident.household_id
    data = assert_ok(await call(demo, "backend_ping", identity=resident))  # 内部接口：客户端带上了服务令牌
    assert data == {"ok": True}


async def test_backend_rejects_wrong_service_token(backend, resident, monkeypatch):
    monkeypatch.setattr(backend_client, "SERVICE_TOKEN", "wrong-token")
    err = assert_error(await call(demo, "backend_ping", identity=resident), "backend_unavailable")
    assert "401" in err["message"]


# ---- 统一返回格式断言 ----


async def test_business_error(resident):
    err = assert_error(await call(demo, "find_room", {"room": "9-9-999"}, identity=resident), "not_found")
    assert err["message"] == "没有找到房号 9-9-999"


def _result(body: Any = None, *, raised: str = "") -> CallToolResult:
    if raised:
        return CallToolResult(content=[TextContent(type="text", text=raised)], is_error=True)
    return CallToolResult(content=[], structured_content=body)


@pytest.mark.parametrize(
    ("body", "raised", "expect"),
    [
        (None, "boom", "工具抛了异常"),
        (None, "", "没有结构化返回"),
        ({"ok": True}, "", "只能有 ok、data"),
        ({"ok": True, "data": 1, "msg": "x"}, "", "只能有 ok、data"),
        ({"ok": "yes", "data": 1}, "", "ok 要是 true 或 false"),
        ({"ok": False, "message": "x"}, "", "只能有 ok、error"),
        ({"ok": False, "error": "出错了"}, "", "error 要是"),
        ({"ok": False, "error": {"code": "NotFound", "message": "x"}}, "", "错误码"),
        ({"ok": False, "error": {"code": "not_found", "message": " "}}, "", "给居民看的话"),
    ],
)
def test_bad_format_fails(body, raised, expect):
    result = _result(body, raised=raised)
    assert any(expect in p for p in problems(result)), problems(result)
    with pytest.raises(AssertionError, match="返回格式不对"):
        assert_ok(result)
    with pytest.raises(AssertionError, match="返回格式不对"):
        assert_error(result)


def test_ok_and_error_mismatch():
    with pytest.raises(AssertionError, match="期望成功"):
        assert_ok(_result({"ok": False, "error": {"code": "x", "message": "不行"}}))
    with pytest.raises(AssertionError, match="期望失败"):
        assert_error(_result({"ok": True, "data": None}))
    with pytest.raises(AssertionError, match="期望错误码 a"):
        assert_error(_result({"ok": False, "error": {"code": "b", "message": "不行"}}), "a")


def test_error_builder_rejects_bad_code():
    with pytest.raises(ValueError):
        error("NotFound", "x")
    with pytest.raises(ValueError):
        error("not_found", "  ")
    assert Identity(agent="a", trace_id="t").to_meta() == {
        "hys/identity": {
            "agent": "a",
            "trace_id": "t",
            "user_id": None,
            "household_id": None,
            "merchant_user_id": None,  # 商户端 AI 店长对话才有（D-216）
        }
    }
