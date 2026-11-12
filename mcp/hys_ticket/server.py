"""hys-ticket 报修工单：居民一句话报修建单（docs/mcp-tools/ticket.md）。

建单 create_ticket 归报修建单（A，A2-23～A2-25）；查进度、取消、催单、评价归 B，写好后加在这个文件里。

启动：cd mcp && python -m hys_ticket.server    → http://127.0.0.1:8202/mcp
"""

import os
from typing import Annotated, Any

from mcp.server.mcpserver import Context, MCPServer
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer("hys-ticket", instructions="报修工单：居民报修建单。")

NOT_BOUND = "您还没有绑定房屋，绑定后才能报修"


@server.tool(title="建报修单")
async def create_ticket(
    ctx: Context,
    category: Annotated[str, Field(description="报修分类：水电、管道漏水、门窗门锁、电梯、燃气、公共设施、其他")],
    urgency: Annotated[
        str, Field(description="紧急度：normal（一般）、urgent（紧急）、critical（特急）；判断不了填 urgent")
    ],
    title: Annotated[str, Field(description="一句话标题，如「厨房水管漏水」")],
    description: Annotated[str, Field(description="问题描述：位置、现象、能否进门、方便的联系时间；公共区域写清地点")],
    idempotency_key: Annotated[str, Field(description="幂等键：同一次报修重试时用同一个，换了内容再报换一个")],
    photos: Annotated[
        list[int] | None, Field(description="居民在对话里发的照片编号（file_id），没发照片不传；最多 6 张")
    ] = None,
) -> dict[str, Any]:
    """给居民当前房屋建一张报修单，返回工单号和处理时限。建单前先向居民复述信息、得到确认。"""
    who = current_identity(ctx)
    if who.user_id is None or who.household_id is None:  # 不是居民对话，或居民还没绑定房屋
        return error("not_bound", NOT_BOUND)
    body = {
        "resident_id": who.user_id,
        "house_id": who.household_id,
        "category": category,
        "urgency": urgency,
        "title": title,
        "description": description,
        "photos": photos or [],
    }
    async with backend.client() as http:
        r = await http.post("/api/internal/tickets", json=body)
    if r.status_code == 403:
        return error("not_bound", r.json()["detail"])
    if r.status_code == 400:
        return error("invalid_argument", r.json()["detail"])
    r.raise_for_status()  # 其他错误照实抛出，网关记进审计
    return ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("TICKET_PORT", "8202")),
    )
