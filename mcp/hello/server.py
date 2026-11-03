"""hello MCP：样例服务，给网关和智能体运行时联调用（A1-24）。

两个工具：echo 原样返回、now 返回北京时间。返回格式按 CLAUDE.md 第 4 节：{"ok": true, "data": ...}。

启动：cd mcp && python -m hello.server    → http://127.0.0.1:8201/mcp（Streamable HTTP）
"""

import os
from datetime import datetime, timedelta, timezone
from typing import Any

from mcp.server.mcpserver import MCPServer

CN = timezone(timedelta(hours=8))

server = MCPServer("hello", instructions="样例服务：echo 原样返回文字，now 返回北京时间。")


@server.tool()
def echo(text: str) -> dict[str, Any]:
    """原样返回传入的文字。"""
    return {"ok": True, "data": {"text": text}}


@server.tool()
def now() -> dict[str, Any]:
    """返回当前北京时间（ISO 8601，带时区）。"""
    return {"ok": True, "data": {"now": datetime.now(CN).isoformat(timespec="seconds"), "timezone": "Asia/Shanghai"}}


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("HELLO_PORT", "8201")),
    )
