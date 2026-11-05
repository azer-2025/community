"""契约测试工具（A2-02、A2-03）：像网关一样带着身份调工具，并按统一返回格式严格断言。

    from hys.testing import assert_error, assert_ok, call

    async def test_my_tickets(backend, resident):          # 夹具在 mcp/conftest.py：测试库 + 测试库里的一位居民
        data = assert_ok(await call(server, "my_tickets", identity=resident))
        ...
        err = assert_error(await call(server, "cancel_ticket", {"ticket_no": "T-x"}, identity=resident), "not_found")

格式不对时断言失败并说明哪里不对：工具抛了异常、没有结构化返回、多了或少了字段、错误码不合规、错误没写给居民看的话。
"""

from typing import Any

from mcp import Client
from mcp.server.mcpserver import MCPServer
from mcp.types import CallToolResult

from .identity import Identity
from .result import CODE


async def call(
    server: MCPServer, tool: str, arguments: dict[str, Any] | None = None, *, identity: Identity | None
) -> CallToolResult:
    """进程内连服务调一次工具；identity 按网关的方式放进 `_meta`。传 None 模拟没经网关的调用。"""
    async with Client(server) as client:
        return await client.call_tool(tool, arguments or {}, meta=identity.to_meta() if identity else None)


def problems(result: CallToolResult) -> list[str]:
    """返回不符合统一格式的地方；空列表表示格式正确（不论 ok 是真是假）。"""
    if result.is_error:
        text = " ".join(getattr(c, "text", "") for c in result.content)
        return [f"工具抛了异常，没有按 {{ok, error}} 返回：{text}"]
    body = result.structured_content
    if not isinstance(body, dict):
        return ["没有结构化返回：工具要返回 dict（用 hys.result 的 ok() / error()）"]
    if body.get("ok") is True:
        return [] if set(body) == {"ok", "data"} else [f"成功时只能有 ok、data 两个字段，现在是 {sorted(body)}"]
    if body.get("ok") is not False:
        return [f"ok 要是 true 或 false，现在是 {body.get('ok')!r}"]
    if set(body) != {"ok", "error"}:
        return [f"失败时只能有 ok、error 两个字段，现在是 {sorted(body)}"]
    err = body["error"]
    if not isinstance(err, dict) or set(err) != {"code", "message"}:
        return [f"error 要是 {{code, message}}，现在是 {err!r}"]
    found = []
    if not isinstance(err["code"], str) or not CODE.fullmatch(err["code"]):
        found.append(f"错误码要用小写字母、数字和下划线，现在是 {err['code']!r}")
    if not isinstance(err["message"], str) or not err["message"].strip():
        found.append("error.message 要写一句给居民看的话")
    return found


def assert_ok(result: CallToolResult) -> Any:
    """断言格式正确且成功，返回 data。"""
    found = problems(result)
    assert not found, "返回格式不对：" + "；".join(found)
    body = result.structured_content
    assert body["ok"] is True, f"期望成功，实际失败：{body['error']}"
    return body["data"]


def assert_error(result: CallToolResult, code: str | None = None) -> dict[str, str]:
    """断言格式正确且失败（可指定错误码），返回 error。"""
    found = problems(result)
    assert not found, "返回格式不对：" + "；".join(found)
    body = result.structured_content
    assert body["ok"] is False, f"期望失败，实际成功：{body['data']!r}"
    if code is not None:
        assert body["error"]["code"] == code, f"期望错误码 {code}，实际 {body['error']['code']}"
    return body["error"]
