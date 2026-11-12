"""hys-album AI 相册：家庭管家一句话搜家里的照片，回照片卡（docs/mcp-tools/album.md，A4-35，D-120）。

启动：cd mcp && python -m hys_album.server    → http://127.0.0.1:8231/mcp
"""

import os
from typing import Annotated, Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer("hys-album", instructions="AI 相册：按一句话（时间、人物、场景）搜家里的照片，回照片卡。")
READ_ONLY = ToolAnnotations(read_only_hint=True)
NOT_BOUND = "您还没有绑定房屋，绑定后才能用家庭相册"


@server.tool(title="搜家庭相册", annotations=READ_ONLY)
async def search_photos(
    ctx: Context,
    query: Annotated[str, Field(description="居民的原话，如「去年春节在外婆家的照片」，不超过 40 个字")],
) -> dict[str, Any]:
    """按居民的一句话在本户相册里找照片（时间 + 人物 + 场景），回照片卡：最多 6 张缩略图和在相册里看全部的链接。"""
    who = current_identity(ctx)
    if who.user_id is None or who.household_id is None:
        return error("not_bound", NOT_BOUND)
    body = {"resident_id": who.user_id, "house_id": who.household_id, "query": query}
    async with backend.client() as http:
        r = await http.post("/api/internal/album/search", json=body)
    if r.status_code == 403:
        return error("not_bound", r.json()["detail"])
    if r.status_code in (400, 422):
        detail = r.json()["detail"]
        return error("invalid_argument", detail if isinstance(detail, str) else "一句话不超过 40 个字")
    r.raise_for_status()  # 其他错误照实抛出，网关记进审计
    return ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("ALBUM_PORT", "8231")),
    )
