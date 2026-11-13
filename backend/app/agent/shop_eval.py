"""AI 店长智能体评测用的工具（B4-49）：工具名、参数、说明照 mcp/hys_shop/server.py（mcp/hys_shop/tests 比对两边一致），
返回 agents/evals/shop-manager-data.json 里固定的一份演示数据（演示库里鲜多多生鲜的数，导出一次存下），
这样题目里的期望数字是定的，不随演示库重新生成而变。题目 expect 里写 role = "clerk" 的按店员答：只有自己门店，
店员不能用的三个工具返回 forbidden。
D-217 加的评价、商品照样返回文件里的数；写草稿的工具不写库，返回一份像真的草稿（店员调返回 forbidden）。
D-225 加的优惠券、预约排号：文件里有就返回文件里的（重新 dump 时导出），没有返回空的。

导出演示数据（演示库要有数；文件进仓库，题目照它写）：

    python -m app.agent.shop_eval dump
"""

import json
import sys
from typing import Annotated, Any, Literal

from mcp.server.mcpserver import MCPServer
from pydantic import Field

from ..config import AGENTS_DIR

DATA_FILE = AGENTS_DIR / "evals" / "shop-manager-data.json"
OWNER_PHONE, CLERK_PHONE = "13900000201", "13900000202"  # 鲜多多：两家门店，店员在东门店
FORBIDDEN = {
    "ok": False,
    "error": {"code": "forbidden", "message": "这个要店长来，店员只能查自己门店的报告、今天的订单、商品和评价"},
}
StoreId = Annotated[int | None, Field(description="门店编号（my_stores 里有）；不填 = 这个账号能看的全部门店")]
IdemKey = Annotated[str, Field(description="幂等键：网络重试时用同一个，每次写新内容换一个新的")]
ReviewSource = Annotated[
    Literal["shop", "nearby"],
    Field(description="评价从哪来（list_reviews 里有）：shop 周边好店线上下单 / nearby 附近店铺页到店买单"),
]
CHANNELS = ("moments", "xhs", "douyin")


def load_data() -> dict[str, Any]:
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def _ok(data: Any) -> dict[str, Any]:
    return {"ok": True, "data": data}


def server_for(case: dict[str, Any], data: dict[str, Any], called: list[str]) -> MCPServer:
    role = case.get("expect", {}).get("role", "owner")
    mine = data[role]
    server = MCPServer("eval-shop")

    def missing(what: str) -> dict[str, Any]:
        return {"ok": False, "error": {"code": "not_found", "message": f"没有{what}的数"}}

    @server.tool()
    def my_stores() -> dict[str, Any]:
        """今天的日期、商户名、经营类别、当前账号是店长还是店员、能看的门店（编号、名称、营业时间）。"""
        called.append("my_stores")
        return _ok(mine["my_stores"])

    @server.tool()
    def sales_summary(
        kind: Annotated[str, Field(description="day 日报 / week 周报 / month 月报")] = "day",
        day: Annotated[
            str | None,
            Field(description="日期，如 2026-11-10：看这一天所在的那一天、那一周、那个月；不填 = 昨天、上周、上个月"),
        ] = None,
        store_id: StoreId = None,
    ) -> dict[str, Any]:
        """营业额、单数、客单价（周边好店订单和收银数据分开、再加总），环比同比、爆品前 5、按天趋势、各门店的数、建议。金额单位是分。"""
        called.append("sales_summary")
        if kind not in ("day", "week", "month"):
            return {"ok": False, "error": {"code": "invalid_argument", "message": "报告只有日报、周报、月报"}}
        key = f"{kind}|{day or ''}|{store_id or ''}"
        if key not in mine["reports"]:
            # 写了日期的，换成这一期的开始那天再找一次（周报写了周三也是那一周）
            alias = mine["aliases"].get(key)
            if alias is None:
                return missing("这段时间、这家门店")
            key = alias
        return _ok(mine["reports"][key])

    @server.tool()
    def today_orders(store_id: StoreId = None) -> dict[str, Any]:
        """周边好店今天的单数、营业额、平均接单用时、高峰时段、卖得最好的，以及还在进行中的订单。金额单位是分。"""
        called.append("today_orders")
        if store_id is None or [x["id"] for x in mine["my_stores"]["stores"]] == [store_id]:
            return _ok(mine["today"])
        by_store = mine.get("today_by_store", {})
        return _ok(by_store[str(store_id)]) if str(store_id) in by_store else missing("这家门店今天的订单")

    @server.tool()
    def product_ranking(store_id: StoreId = None) -> dict[str, Any]:
        """最近 7 天（到昨天）卖得最好的 5 样（销量、和再往前 7 天比），和卖不动的商品。只有店长能查。"""
        called.append("product_ranking")
        if role == "clerk":
            return FORBIDDEN
        return _ok(mine["products"][str(store_id or "")])

    @server.tool()
    def restock_advice(store_id: StoreId = None) -> dict[str, Any]:
        """有库存数据的商品：估计还剩多少、够卖几天、要不要补、补多少；没有库存数据的门店会说明。只有店长能查。"""
        called.append("restock_advice")
        if role == "clerk":
            return FORBIDDEN
        return _ok([s for s in mine["restock"] if store_id in (None, s["store_id"])])

    @server.tool()
    def staffing_advice(store_id: StoreId = None) -> dict[str, Any]:
        """按最近 4 周每小时的单数，工作日、周末各个时段建议几个人。只有店长能查。"""
        called.append("staffing_advice")
        if role == "clerk":
            return FORBIDDEN
        return _ok([s for s in mine["staffing"] if store_id in (None, s["store_id"])])

    @server.tool()
    def list_reviews(
        stars_max: Annotated[int | None, Field(description="只看几星及以下，如 3 = 差评；不填 = 全部")] = None,
        unreplied: Annotated[bool, Field(description="true = 只看还没回复的")] = False,
        store_id: StoreId = None,
    ) -> dict[str, Any]:
        """最近 30 天居民的评价（新的在前）：评价编号、门店、几星、写的话、买了什么、回复和回复草稿；平均分、差评数。"""
        called.append("list_reviews")
        items = [
            r
            for r in mine["reviews"]["items"]
            if (stars_max is None or r["stars"] <= stars_max)
            and (not unreplied or not r["reply"])
            and store_id in (None, r["store_id"])
        ]
        return _ok({"summary": mine["reviews"]["summary"], "items": items})

    @server.tool()
    def product_info(
        keyword: Annotated[str, Field(description="商品名里有这几个字的；不填 = 全部（最多 50 样）")] = "",
        store_id: StoreId = None,
    ) -> dict[str, Any]:
        """商品：编号、门店、名称、分类、价格（分）、在不在售、最近一次库存和日期、最近 7 天卖了多少。"""
        called.append("product_info")
        return _ok([g for g in mine["goods"] if keyword in g["name"] and store_id in (None, g["store_id"])])

    @server.tool()
    def list_coupons() -> dict[str, Any]:
        """本店发的满减券（新的在前）：满多少减多少、哪家门店能用、什么时候到期、发了几张、领了几张、用了几张、现在什么状态。金额单位是分。"""
        called.append("list_coupons")
        return _ok(mine.get("coupons", {"items": []}))

    @server.tool()
    def booking_today(store_id: StoreId = None) -> dict[str, Any]:
        """今天每家门店的排号和预约：开没开排号、预约，排队的号和状态（等待、叫到、到店、过号），今天约了哪些时段、谁到了。"""
        called.append("booking_today")
        got = mine.get("booking", {"day": mine["my_stores"]["today"], "stores": []})
        return _ok({**got, "stores": [x for x in got["stores"] if store_id in (None, x["store_id"])]})

    @server.tool()
    def draft_review_reply(
        review_id: Annotated[int, Field(description="评价编号（list_reviews 里有）")],
        text: Annotated[str, Field(description="回复的话，300 字以内")],
        idempotency_key: IdemKey,
        source: ReviewSource = "shop",
    ) -> dict[str, Any]:
        """把回复存成这条评价的草稿（再写一次覆盖），商户点「确认回复」才发给居民。只有店长能用。"""
        called.append("draft_review_reply")
        if role == "clerk":
            return FORBIDDEN
        items = mine["reviews"]["items"]
        review = next((r for r in items if r["id"] == review_id and r.get("source", "shop") == source), None)
        if review is None:
            return {"ok": False, "error": {"code": "not_found", "message": "没有这条评价"}}
        kind = "review_reply" if source == "shop" else "nearby_review_reply"
        return _ok({"kind": kind, "id": review_id, "review": {**review, "draft": text}})

    @server.tool()
    def draft_marketing(
        channel: Annotated[str, Field(description="moments 朋友圈 / xhs 小红书 / douyin 抖音脚本")],
        promo: Annotated[str, Field(description="这次推什么：新品、活动、到货、价格、时间，照商户说的写，不编")],
        idempotency_key: IdemKey,
        products: Annotated[list[str] | None, Field(description="写到的商品名（product_info 里有的）")] = None,
        store_id: StoreId = None,
    ) -> dict[str, Any]:
        """按营销文案智能体写一稿，存成营销内容的草稿：编号、正文、违禁词、给商户的提示。要十几秒。只有店长能用。"""
        called.append("draft_marketing")
        if role == "clerk":
            return FORBIDDEN
        if channel not in CHANNELS:
            return {"ok": False, "error": {"code": "invalid_argument", "message": "渠道只有：moments、xhs、douyin"}}
        names = {g["name"] for g in mine["goods"]}
        if unknown := [n for n in products or [] if n not in names]:
            return {"ok": False, "error": {"code": "not_found", "message": f"本店没有在售的：{'、'.join(unknown)}"}}
        body = f"{promo}。{'、'.join(products or [])}，欢迎来店里看看。"
        return _ok({"kind": "marketing", "id": 901, "channel": channel, "status": "draft", "body": body, "flagged": []})

    @server.tool()
    def revise_marketing(
        content_id: Annotated[int, Field(description="营销内容编号（draft_marketing 返回的 id）")],
        text: Annotated[str, Field(description="改好的整篇正文")],
        idempotency_key: IdemKey,
    ) -> dict[str, Any]:
        """改一条营销草稿的正文（已确认的改不了），重新查违禁词。只有店长能用。"""
        called.append("revise_marketing")
        if role == "clerk":
            return FORBIDDEN
        return _ok({"kind": "marketing", "id": content_id, "status": "draft", "body": text, "flagged": []})

    @server.tool()
    def draft_staff_notice(
        text: Annotated[str, Field(description="要告诉店员的话，200 字以内")],
        idempotency_key: IdemKey,
        store_id: StoreId = None,
        notice_id: Annotated[int | None, Field(description="改哪一条草稿（之前返回的 id）；不填 = 新写一条")] = None,
    ) -> dict[str, Any]:
        """写一条给店员的通知草稿：会发给哪些店员；商户点「发送」才发。只有店长能用。"""
        called.append("draft_staff_notice")
        if role == "clerk":
            return FORBIDDEN
        stores = {s["id"]: s["name"] for s in mine["my_stores"]["stores"]}
        if store_id is not None and store_id not in stores:
            return missing("这家门店")
        store = stores[store_id] if store_id is not None else "全部门店"
        return _ok(
            {"kind": "notice", "id": notice_id or 701, "status": "draft", "text": text, "store": store, "to": ["店员"]}
        )

    return server


def reviews_goods(db: Any, get: Any, user: Any) -> dict[str, Any]:
    """D-217 加的两样：评价（商户端接口的）、商品（和 product_info 一样）。"""
    from ..services import shop_agent

    stores = [user.store] if user.store_id else list(user.merchant.stores)
    return {
        "reviews": get("/api/merchant/shop/reviews"),
        "goods": shop_agent.products(db, stores),
        "coupons": {"items": get("/api/merchant/shop/coupons")["items"]},
    }


def dump() -> None:
    """从本机库（演示数据）导出评测用的一份数。"""
    from datetime import timedelta

    from fastapi.testclient import TestClient
    from sqlalchemy import select

    from .. import config
    from ..db import SessionLocal
    from ..main import app
    from ..models.merchant import MerchantUser
    from ..security import create_merchant_token
    from ..services import shop_report
    from ..timeutil import cn_today

    today = cn_today()
    out: dict[str, Any] = {"exported_on": today.isoformat()}
    with TestClient(app) as c, SessionLocal() as db:
        for role, phone in (("owner", OWNER_PHONE), ("clerk", CLERK_PHONE)):
            user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
            h = {"Authorization": f"Bearer {create_merchant_token(user.id)}"}

            def get(path: str, h: dict[str, str] = h) -> Any:
                r = c.get(path, headers=h)
                r.raise_for_status()
                return r.json()

            stores = [user.store] if user.store_id else list(user.merchant.stores)
            mine: dict[str, Any] = {
                "my_stores": {
                    "today": today.isoformat(),
                    "merchant": user.merchant.name,
                    "category": user.merchant.category,
                    "role": user.role,
                    "stores": [{"id": s.id, "name": s.name, "hours": s.hours, "is_open": s.is_open} for s in stores],
                },
                "reports": {},
                "aliases": {},
            }
            refs: list[tuple[str, Any]] = [("day", None), ("week", None), ("month", None)]
            refs += [("day", today - timedelta(days=i)) for i in range(2, 8)]
            refs += [("week", today), ("month", today)]
            for kind, ref in refs:
                for sid in [None, *(s.id for s in stores)] if len(stores) > 1 else [None]:
                    q = f"/api/merchant/shop/report?kind={kind}" + (f"&day={ref}" if ref else "")
                    q += f"&store_id={sid}" if sid else ""
                    rep = get(q)
                    key = f"{kind}|{ref or ''}|{sid or ''}"
                    mine["reports"][key] = rep
                    # 同一期里的每一天都指到这一份（周报问周三、月报问 15 号）
                    start, end = shop_report.period_of(kind, ref or shop_report.latest_ref(kind, today))
                    d = start
                    while d <= end:
                        mine["aliases"].setdefault(f"{kind}|{d}|{sid or ''}", key)
                        d += timedelta(days=1)
            mine["today"] = get("/api/merchant/shop/today")
            mine["today"] = {
                "day": today.isoformat(),
                "stats": mine["today"]["stats"],
                "week": mine["today"]["week"],
                "open": [o for o in mine["today"]["orders"] if o["status"] in ("new", "making", "ready")],
            }
            if len(stores) > 1:  # 店长按门店查今天的订单（D-225 today_orders 加了 store_id）
                svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
                mine["today_by_store"] = {
                    str(s.id): c.get(
                        f"/api/internal/shop/today?merchant_user_id={user.id}&store_id={s.id}", headers=svc
                    ).json()
                    for s in stores
                }
            if role == "owner":
                mine["products"] = {
                    str(sid or ""): get("/api/merchant/shop/analysis/products" + (f"?store_id={sid}" if sid else ""))
                    for sid in [None, *(s.id for s in stores)]
                }
                mine["restock"] = get("/api/merchant/shop/analysis/restock")
                mine["staffing"] = get("/api/merchant/shop/analysis/staffing")
            mine.update(reviews_goods(db, get, user))
            out[role] = mine
    DATA_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"已导出到 {DATA_FILE}")


if __name__ == "__main__":
    if sys.argv[1:] != ["dump"]:
        raise SystemExit("用法：python -m app.agent.shop_eval dump")
    dump()
