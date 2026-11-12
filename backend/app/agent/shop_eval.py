"""AI 店长智能体评测用的工具（B4-49）：工具名、参数、说明照 mcp/hys_shop/server.py（mcp/hys_shop/tests 比对两边一致），
返回 agents/evals/shop-manager-data.json 里固定的一份演示数据（演示库里鲜多多生鲜的数，导出一次存下），
这样题目里的期望数字是定的，不随演示库重新生成而变。题目 expect 里写 role = "clerk" 的按店员答：只有自己门店，
店员不能用的三个工具返回 forbidden。

导出演示数据（演示库要有数；文件进仓库，题目照它写）：

    python -m app.agent.shop_eval dump
"""

import json
import sys
from typing import Annotated, Any

from mcp.server.mcpserver import MCPServer
from pydantic import Field

from ..config import AGENTS_DIR

DATA_FILE = AGENTS_DIR / "evals" / "shop-manager-data.json"
OWNER_PHONE, CLERK_PHONE = "13900000201", "13900000202"  # 鲜多多：两家门店，店员在东门店
FORBIDDEN = {"ok": False, "error": {"code": "forbidden", "message": "店员只能看自己门店的经营报告，这个要店长来看"}}
StoreId = Annotated[int | None, Field(description="门店编号（my_stores 里有）；不填 = 这个账号能看的全部门店")]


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
    def today_orders() -> dict[str, Any]:
        """周边好店今天的单数、营业额、平均接单用时、高峰时段、卖得最好的，以及还在进行中的订单。金额单位是分。"""
        called.append("today_orders")
        return _ok(mine["today"])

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

    return server


def dump() -> None:
    """从本机库（演示数据）导出评测用的一份数。"""
    from datetime import timedelta

    from fastapi.testclient import TestClient
    from sqlalchemy import select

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
            if role == "owner":
                mine["products"] = {
                    str(sid or ""): get("/api/merchant/shop/analysis/products" + (f"?store_id={sid}" if sid else ""))
                    for sid in [None, *(s.id for s in stores)]
                }
                mine["restock"] = get("/api/merchant/shop/analysis/restock")
                mine["staffing"] = get("/api/merchant/shop/analysis/staffing")
            out[role] = mine
    DATA_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"已导出到 {DATA_FILE}")


if __name__ == "__main__":
    if sys.argv[1:] != ["dump"]:
        raise SystemExit("用法：python -m app.agent.shop_eval dump")
    dump()
