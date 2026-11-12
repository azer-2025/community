"""hys-shop AI 店长：商户端「AI 店长」对话查经营数据（docs/mcp-tools/shop.md，B4-50，D-216）。

只有读类工具。商户账号只取自网关注入的身份（merchant_user_id），中台内部接口 /api/internal/shop/* 按它查，
店长、店员能看什么和商户端接口一样（店员只看自己门店的日报和订单，B4-51）。

启动：cd mcp && python -m hys_shop.server    → http://127.0.0.1:8205/mcp
"""

import os
from typing import Annotated, Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer("hys-shop", instructions="AI 店长：查商户的经营报告、订单、爆品滞销、补货和排班建议。")

READ_ONLY = ToolAnnotations(read_only_hint=True)
NO_MERCHANT = "这里只能查商户自己的经营数据，请在商户端登录后再问"
StoreId = Annotated[int | None, Field(description="门店编号（my_stores 里有）；不填 = 这个账号能看的全部门店")]


async def _get(ctx: Context, path: str, **params: Any) -> dict[str, Any]:
    who = current_identity(ctx)
    if who.merchant_user_id is None:
        return error("no_merchant", NO_MERCHANT)
    query = {"merchant_user_id": who.merchant_user_id, **{k: v for k, v in params.items() if v is not None}}
    async with backend.client() as http:
        r = await http.get(f"/api/internal/shop/{path}", params=query)
    if r.status_code == 403:
        return error("forbidden", r.json()["detail"])
    if r.status_code == 404:
        return error("not_found", r.json()["detail"])
    if r.status_code in (400, 422):
        detail = r.json()["detail"]
        return error("invalid_argument", detail if isinstance(detail, str) else "参数不对，请检查日期和门店编号")
    r.raise_for_status()  # 其他错误照实抛出，网关记进审计
    return ok(r.json())


@server.tool(title="我的门店", annotations=READ_ONLY)
async def my_stores(ctx: Context) -> dict[str, Any]:
    """今天的日期、商户名、经营类别、当前账号是店长还是店员、能看的门店（编号、名称、营业时间）。"""
    return await _get(ctx, "stores")


@server.tool(title="经营报告", annotations=READ_ONLY)
async def sales_summary(
    ctx: Context,
    kind: Annotated[str, Field(description="day 日报 / week 周报 / month 月报")] = "day",
    day: Annotated[
        str | None,
        Field(description="日期，如 2026-11-10：看这一天所在的那一天、那一周、那个月；不填 = 昨天、上周、上个月"),
    ] = None,
    store_id: StoreId = None,
) -> dict[str, Any]:
    """营业额、单数、客单价（周边好店订单和收银数据分开、再加总），环比同比、爆品前 5、按天趋势、各门店的数、建议。金额单位是分。"""
    return await _get(ctx, "report", kind=kind, day=day, store_id=store_id)


@server.tool(title="今天的订单", annotations=READ_ONLY)
async def today_orders(ctx: Context) -> dict[str, Any]:
    """周边好店今天的单数、营业额、平均接单用时、高峰时段、卖得最好的，以及还在进行中的订单。金额单位是分。"""
    return await _get(ctx, "today")


@server.tool(title="爆品与滞销", annotations=READ_ONLY)
async def product_ranking(ctx: Context, store_id: StoreId = None) -> dict[str, Any]:
    """最近 7 天（到昨天）卖得最好的 5 样（销量、和再往前 7 天比），和卖不动的商品。只有店长能查。"""
    return await _get(ctx, "products", store_id=store_id)


@server.tool(title="补货建议", annotations=READ_ONLY)
async def restock_advice(ctx: Context, store_id: StoreId = None) -> dict[str, Any]:
    """有库存数据的商品：估计还剩多少、够卖几天、要不要补、补多少；没有库存数据的门店会说明。只有店长能查。"""
    return await _get(ctx, "restock", store_id=store_id)


@server.tool(title="排班建议", annotations=READ_ONLY)
async def staffing_advice(ctx: Context, store_id: StoreId = None) -> dict[str, Any]:
    """按最近 4 周每小时的单数，工作日、周末各个时段建议几个人。只有店长能查。"""
    return await _get(ctx, "staffing", store_id=store_id)


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("SHOP_PORT", "8205")),
    )
