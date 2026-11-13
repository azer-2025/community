"""hys-shop AI 店长：商户端「AI 店长」对话查经营数据（docs/mcp-tools/shop.md，B4-50，D-216）。

读类查经营数据、评价、商品；写类只写草稿（评价回复、营销文案、店内通知，D-217），商户在商户端点确认才发出去。
商户账号只取自网关注入的身份（merchant_user_id），中台内部接口 /api/internal/shop/* 按它查、按它写，
店长、店员能做什么和商户端接口一样（店员只查自己门店的报告、订单、商品和评价，写草稿只有店长，B4-51）。

启动：cd mcp && python -m hys_shop.server    → http://127.0.0.1:8205/mcp
"""

import os
from typing import Annotated, Any, Literal

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer(
    "hys-shop",
    instructions="AI 店长：查商户的经营报告、订单、爆品滞销、补货、排班、评价、商品、优惠券和今天的预约排号；写评价回复、营销文案、店内通知的草稿。",
)

READ_ONLY = ToolAnnotations(read_only_hint=True)
NO_MERCHANT = "这里只能查商户自己的经营数据，请在商户端登录后再问"
StoreId = Annotated[int | None, Field(description="门店编号（my_stores 里有）；不填 = 这个账号能看的全部门店")]


IdemKey = Annotated[str, Field(description="幂等键：网络重试时用同一个，每次写新内容换一个新的")]
ReviewSource = Annotated[
    Literal["shop", "nearby"],
    Field(description="评价从哪来（list_reviews 里有）：shop 周边好店线上下单 / nearby 附近店铺页到店买单"),
]


async def _call(ctx: Context, method: str, path: str, **params: Any) -> dict[str, Any]:
    """GET 的参数放查询串，POST 的放请求体；商户账号一律取网关注入的。"""
    who = current_identity(ctx)
    if who.merchant_user_id is None:
        return error("no_merchant", NO_MERCHANT)
    args = {"merchant_user_id": who.merchant_user_id, **{k: v for k, v in params.items() if v is not None}}
    async with backend.client() as http:
        if method == "GET":
            r = await http.get(f"/api/internal/shop/{path}", params=args)
        else:
            r = await http.post(f"/api/internal/shop/{path}", json=args)
    if r.status_code == 403:
        return error("forbidden", r.json()["detail"])
    if r.status_code == 404:
        return error("not_found", r.json()["detail"])
    if r.status_code == 409:
        return error("conflict", r.json()["detail"])
    if r.status_code in (502, 503):
        return error("unavailable", r.json()["detail"])
    if r.status_code in (400, 422):
        detail = r.json()["detail"]
        return error("invalid_argument", detail if isinstance(detail, str) else "参数不对，请检查日期和门店编号")
    r.raise_for_status()  # 其他错误照实抛出，网关记进审计
    return ok(r.json())


async def _get(ctx: Context, path: str, **params: Any) -> dict[str, Any]:
    return await _call(ctx, "GET", path, **params)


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
async def today_orders(ctx: Context, store_id: StoreId = None) -> dict[str, Any]:
    """周边好店今天的单数、营业额、平均接单用时、高峰时段、卖得最好的，以及还在进行中的订单。金额单位是分。"""
    return await _get(ctx, "today", store_id=store_id)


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


@server.tool(title="评价", annotations=READ_ONLY)
async def list_reviews(
    ctx: Context,
    stars_max: Annotated[int | None, Field(description="只看几星及以下，如 3 = 差评；不填 = 全部")] = None,
    unreplied: Annotated[bool, Field(description="true = 只看还没回复的")] = False,
    store_id: StoreId = None,
) -> dict[str, Any]:
    """最近 30 天居民的评价（新的在前）：评价编号、门店、几星、写的话、买了什么、回复和回复草稿；平均分、差评数。"""
    return await _get(ctx, "reviews", stars_max=stars_max, unreplied=unreplied, store_id=store_id)


@server.tool(title="商品", annotations=READ_ONLY)
async def product_info(
    ctx: Context,
    keyword: Annotated[str, Field(description="商品名里有这几个字的；不填 = 全部（最多 50 样）")] = "",
    store_id: StoreId = None,
) -> dict[str, Any]:
    """商品：编号、门店、名称、分类、价格（分）、在不在售、最近一次库存和日期、最近 7 天卖了多少。"""
    return await _get(ctx, "goods", keyword=keyword, store_id=store_id)


@server.tool(title="优惠券", annotations=READ_ONLY)
async def list_coupons(ctx: Context) -> dict[str, Any]:
    """本店发的满减券（新的在前）：满多少减多少、哪家门店能用、什么时候到期、发了几张、领了几张、用了几张、现在什么状态。金额单位是分。"""
    return await _get(ctx, "my-coupons")


@server.tool(title="预约排号", annotations=READ_ONLY)
async def booking_today(ctx: Context, store_id: StoreId = None) -> dict[str, Any]:
    """今天每家门店的排号和预约：开没开排号、预约，排队的号和状态（等待、叫到、到店、过号），今天约了哪些时段、谁到了。"""
    return await _get(ctx, "booking-today", store_id=store_id)


@server.tool(title="写评价回复草稿")
async def draft_review_reply(
    ctx: Context,
    review_id: Annotated[int, Field(description="评价编号（list_reviews 里有）")],
    text: Annotated[str, Field(description="回复的话，300 字以内")],
    idempotency_key: IdemKey,
    source: ReviewSource = "shop",
) -> dict[str, Any]:
    """把回复存成这条评价的草稿（再写一次覆盖），商户点「确认回复」才发给居民。只有店长能用。"""
    return await _call(ctx, "POST", f"reviews/{source}/{review_id}/draft", text=text)


@server.tool(title="写营销草稿")
async def draft_marketing(
    ctx: Context,
    channel: Annotated[str, Field(description="moments 朋友圈 / xhs 小红书 / douyin 抖音脚本")],
    promo: Annotated[str, Field(description="这次推什么：新品、活动、到货、价格、时间，照商户说的写，不编")],
    idempotency_key: IdemKey,
    products: Annotated[list[str] | None, Field(description="写到的商品名（product_info 里有的）")] = None,
    store_id: StoreId = None,
) -> dict[str, Any]:
    """按营销文案智能体写一稿，存成营销内容的草稿：编号、正文、违禁词、给商户的提示。要十几秒。只有店长能用。"""
    return await _call(
        ctx, "POST", "marketing-draft", channel=channel, promo=promo, products=products, store_id=store_id
    )


@server.tool(title="改营销草稿")
async def revise_marketing(
    ctx: Context,
    content_id: Annotated[int, Field(description="营销内容编号（draft_marketing 返回的 id）")],
    text: Annotated[str, Field(description="改好的整篇正文")],
    idempotency_key: IdemKey,
) -> dict[str, Any]:
    """改一条营销草稿的正文（已确认的改不了），重新查违禁词。只有店长能用。"""
    return await _call(ctx, "POST", f"marketing/{content_id}/revise", text=text)


@server.tool(title="写店内通知草稿")
async def draft_staff_notice(
    ctx: Context,
    text: Annotated[str, Field(description="要告诉店员的话，200 字以内")],
    idempotency_key: IdemKey,
    store_id: StoreId = None,
    notice_id: Annotated[int | None, Field(description="改哪一条草稿（之前返回的 id）；不填 = 新写一条")] = None,
) -> dict[str, Any]:
    """写一条给店员的通知草稿：会发给哪些店员；商户点「发送」才发。只有店长能用。"""
    return await _call(ctx, "POST", "notices/draft", text=text, store_id=store_id, notice_id=notice_id)


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("SHOP_PORT", "8205")),
    )
