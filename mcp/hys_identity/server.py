"""hys-identity 身份与授权：管家知道在和谁说话、是不是已经绑定、绑了哪几套房（docs/mcp-tools/identity.md，A3-17～A3-19，D-127）。

启动：cd mcp && python -m hys_identity.server    → http://127.0.0.1:8203/mcp
"""

import os
from typing import Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer("hys-identity", instructions="居民身份：当前居民是谁、是否已绑定房屋、绑定了哪几套房。")
READ_ONLY = ToolAnnotations(read_only_hint=True)


async def fetch(ctx: Context, path: str):
    """带上网关注入的居民调中台；会话里没有居民（还没绑定的人、网格员的智能体）就不带，中台按没绑定答。"""
    me = current_identity(ctx)
    params = {"resident_id": me.user_id, "house_id": me.household_id}
    async with backend.client() as http:
        return await http.get(path, params={k: v for k, v in params.items() if v is not None})


@server.tool(title="当前居民", annotations=READ_ONLY)
async def get_current_resident(ctx: Context) -> dict[str, Any]:
    """当前在对话的居民：是否已绑定房屋；绑定了给称呼、手机号后四位、身份、当前房屋和名下几套房，没绑定给引导文案和绑定页。"""
    r = await fetch(ctx, "/api/internal/resident/me")
    r.raise_for_status()  # 出错照实抛出，网关记进审计
    return ok(r.json())


@server.tool(title="我的房屋", annotations=READ_ONLY)
async def list_my_houses(ctx: Context) -> dict[str, Any]:
    """本人绑定的每套房（楼栋、单元、房号、身份），当前这套排第一；没绑定返回 not_bound 和引导文案。"""
    r = await fetch(ctx, "/api/internal/resident/houses")
    if r.status_code == 403:
        body = r.json()
        return error(body["code"], body["message"])
    r.raise_for_status()
    return ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("IDENTITY_PORT", "8203")),
    )
