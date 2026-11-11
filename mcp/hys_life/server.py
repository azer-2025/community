"""hys-life 生活服务：查服务、比价、生成预约草稿（docs/mcp-tools/life.md，B3-42，D-216）。

服务目录、价格、时段、派单都在运营端（D-115），这里只调中台内部接口 /api/internal/life/*，中台再转调运营端。
草稿不下单、不扣钱：居民点草稿里的 link 打开居民端预约页确认并付款。

启动：cd mcp && python -m hys_life.server    → http://127.0.0.1:8216/mcp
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

server = MCPServer("hys-life", instructions="生活服务：查上门服务、比价、生成预约草稿（付款在居民端页面上做）。")
READ_ONLY = ToolAnnotations(read_only_hint=True)
NOT_BOUND = "您还没有绑定房屋，绑定后才能约生活服务"
# 中台内部接口的错误码 → 工具错误码（docs/mcp-tools/life.md「返回的错误码」）
CODES = {400: "invalid_argument", 403: "not_bound", 404: "not_available", 409: "slot_full", 502: "operator_down"}


def _result(r: httpx.Response) -> dict[str, Any]:
    if r.status_code in CODES:
        return error(CODES[r.status_code], r.json()["detail"])
    r.raise_for_status()  # 其他错误照实抛出，网关记进审计
    return ok(r.json())


def _who(ctx: Context) -> int | None:
    who = current_identity(ctx)
    return who.user_id if who.user_id is not None and who.household_id is not None else None


@server.tool(title="查生活服务", annotations=READ_ONLY)
async def list_life_services(
    ctx: Context,
    category: Annotated[str, Field(description="品类，如 家政保洁、家电维修、居家养老；不传返回全部")] = "",
    sort: Annotated[str, Field(description="排序：空 = 推荐（评分高的在前）、rating、price_asc、price_desc")] = "",
) -> dict[str, Any]:
    """本社区能约的上门服务：平台统一价、时长、能不能下单、服务商评分、这位居民能享受的优惠。"""
    rid = _who(ctx)
    if rid is None:
        return error("not_bound", NOT_BOUND)
    async with backend.client() as http:
        r = await http.get(
            "/api/internal/life/services", params={"resident_id": rid, "category": category, "sort": sort}
        )
    return _result(r)


@server.tool(title="生活服务比价", annotations=READ_ONLY)
async def compare_life_services(
    ctx: Context,
    category: Annotated[str, Field(description="品类，如 家政保洁")],
) -> dict[str, Any]:
    """同一品类的服务价目（统一价、实付、每小时折算价）和能接单的服务商口碑（评分、完成单数、好评率、最近评价）。"""
    rid = _who(ctx)
    if rid is None:
        return error("not_bound", NOT_BOUND)
    async with backend.client() as http:
        r = await http.get("/api/internal/life/compare", params={"resident_id": rid, "category": category})
    return _result(r)


@server.tool(title="生成预约草稿", annotations=READ_ONLY)
async def draft_life_booking(
    ctx: Context,
    service: Annotated[str, Field(description="服务名，照 list_life_services 返回的写，如「日常保洁 3 小时」")],
    appointment_at: Annotated[
        str, Field(description="上门时间，带时区的整点，如 2026-11-12T10:00:00+08:00；早 8 点到晚 8 点、7 天以内")
    ],
) -> dict[str, Any]:
    """核对能不能约、算出实付，返回预约草稿和居民端预约页地址；不下单、不扣钱，居民在页面上确认付款。"""
    rid = _who(ctx)
    if rid is None:
        return error("not_bound", NOT_BOUND)
    body = {"resident_id": rid, "service": service, "appointment_at": appointment_at}
    async with backend.client() as http:
        r = await http.post("/api/internal/life/drafts", json=body)
    if r.status_code == 422:
        return error("invalid_argument", "上门时间看不懂，要写成 2026-11-12T10:00:00+08:00 这样")
    return _result(r)


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("LIFE_PORT", "8216")),
    )
