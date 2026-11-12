"""hys-bills 物业缴费：家庭管家查本户待缴、已缴账单，只查不付（docs/mcp-tools/bills.md，D-107、D-137，A3-55）。

要缴费回服务卡进居民端「物业缴费」页面，付款只在页面里。
启动：cd mcp && python -m hys_bills.server    → http://127.0.0.1:8217/mcp
"""

import os
from typing import Annotated, Any

import httpx
from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer(
    "hys-bills", instructions="物业缴费：查本户待缴、已缴的物业费和公摊水电；只查不付，要缴回服务卡进缴费页。"
)
READ_ONLY = ToolAnnotations(read_only_hint=True)

NOT_BOUND = "要先在居民端登录绑定，才能查账单"
STATUS = ("", "unpaid", "paid")


def failed(r: httpx.Response) -> dict[str, Any] | None:
    """中台的业务错误 → 统一的错误返回；别的错误照实抛出，网关记进审计。"""
    codes = {403: "not_bound", 400: "invalid_argument"}
    if r.status_code in codes:
        return error(codes[r.status_code], r.json()["detail"])
    r.raise_for_status()
    return None


@server.tool(title="查物业账单", annotations=READ_ONLY)
async def query_bills(
    ctx: Context,
    status: Annotated[str, Field(description="unpaid 只看待缴、paid 只看已缴，不填看全部")] = "",
) -> dict[str, Any]:
    """查居民这套房的物业账单：待缴几笔、合计多少、每笔怎么算的、什么时候到期，最近缴过的；附一张进缴费页的服务卡。只查不付。"""
    who = current_identity(ctx)
    if who.user_id is None:
        return error("not_bound", NOT_BOUND)
    if status not in STATUS:
        return error("invalid_argument", "status 只能是 unpaid、paid 或不填")
    params: dict[str, Any] = {"resident_id": who.user_id}
    if status:
        params["status"] = status
    async with backend.client() as http:
        r = await http.get("/api/internal/bills/query", params=params)
    return failed(r) or ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("BILLS_PORT", "8217")),
    )
