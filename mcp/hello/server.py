"""hello MCP：样例服务，给网关和智能体运行时联调用（A1-24）。

三个工具：echo 原样返回、now 返回北京时间、whoami 返回网关注入的调用身份（A2-18 联调用）。返回格式按 CLAUDE.md 第 4 节：{"ok": true, "data": ...}。

启动：cd mcp && python -m hello.server    → http://127.0.0.1:8201/mcp（Streamable HTTP）
"""

import os
from datetime import datetime, timedelta, timezone
from typing import Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations

from hys.identity import current_identity

CN = timezone(timedelta(hours=8))

server = MCPServer("hello", instructions="样例服务：echo 原样返回文字，now 返回北京时间，whoami 返回调用身份。")
READ_ONLY = ToolAnnotations(read_only_hint=True)  # 只读工具要标上，注册表据此判风险「读」


@server.tool(title="原样返回", annotations=READ_ONLY)
def echo(text: str) -> dict[str, Any]:
    """原样返回传入的文字。"""
    return {"ok": True, "data": {"text": text}}


@server.tool(title="当前时间", annotations=READ_ONLY)
def now() -> dict[str, Any]:
    """返回当前北京时间（ISO 8601，带时区）。"""
    return {"ok": True, "data": {"now": datetime.now(CN).isoformat(timespec="seconds"), "timezone": "Asia/Shanghai"}}


@server.tool(title="调用身份", annotations=READ_ONLY)
def whoami(ctx: Context) -> dict[str, Any]:
    """返回网关注入的调用身份：智能体、调用链编号、居民、房屋。业务工具就是这样取身份的（hys.identity）。"""
    who = current_identity(ctx)
    return {
        "ok": True,
        "data": {
            "agent": who.agent,
            "trace_id": who.trace_id,
            "user_id": who.user_id,
            "household_id": who.household_id,
        },
    }


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("HELLO_PORT", "8201")),
    )
