"""AI 店长 · 销售数据导入（B2-56，docs/rules/shop.md）：店长上传收银系统导出的 Excel / CSV，先预览再导入。商户令牌，店长。

一期不存原文件（file_id 为空），只存认出来的数据；要留原文件时再接对象存储。
周边好店的订单（D-215）：今天的订单和汇总、接单 / 备好 / 完成 / 取消，店长、店员都能用，店员只看自己门店的。
经营分析（D-216）：日报、周报、月报店长店员都能看（店员只看自己门店的，B4-51）；爆品滞销、补货、排班、手工录入、
推送来的报告只给店长；和 AI 店长对话（shop-manager 智能体，经 MCP 网关调 hys_shop）店长店员都能用。
内部接口 /api/internal/shop/* 给 hys_shop MCP 用，按网关注入的商户账号查，权限和商户端接口一样。
"""

import io
import logging
from datetime import date
from typing import Any

import httpx
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..agent.definition import load_agent
from ..agent.runtime import TurnLimitError, run_turn
from ..agent.tools import connect_gateway
from ..db import get_db
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop import ShopOrder, ShopReport, ShopSalesPeriod
from ..rules.merchant import STATUS
from ..rules.shop import FIELDS, FORMATS, IMPORT_MAX_MB, MANUAL_ITEMS_MAX, ORDER_OPEN, REPORT_KINDS, SOURCES
from ..serial.shop import order_for_merchant
from ..services import shop, shop_report
from ..services.merchant import require_merchant
from ..timeutil import cn_today, iso, utcnow

router = APIRouter(prefix="/api/merchant/shop", tags=["AI 店长"])
internal = APIRouter(prefix="/shop", tags=["AI 店长 · 内部"])
logger = logging.getLogger(__name__)
owner = require_merchant("owner")
anyone = require_merchant("owner", "clerk")
PREVIEW_ROWS = 50


def _store(user: MerchantUser, store_id: int) -> MerchantStore:
    store = next((s for s in user.merchant.stores if s.id == store_id), None)
    if not store:
        raise HTTPException(404, "没有这家门店")
    return store


@router.get("/meta")
def meta(user: MerchantUser = Depends(owner)):
    return {
        "formats": FORMATS,
        "stores": [{"id": s.id, "name": s.name} for s in user.merchant.stores],
        "max_mb": IMPORT_MAX_MB,
    }


TEMPLATE_HEADERS = [name for name, _, aliases in FIELDS.values() if "template" in aliases]  # 标准模板的列，按规则顺序


@router.get("/import-template")
def template(_: MerchantUser = Depends(owner)):
    """标准模板：没有美团收银、银豹，但能自己整理 Excel 的商户用。一天一行一个商品；示例行导入前删掉。"""
    wb = Workbook()
    ws = wb.active
    ws.title = "销售数据"
    ws.append(TEMPLATE_HEADERS)
    ws.append(["2026-11-08", "（示例）热干面", "", "面食", 120, 840, 7, None])
    ws.append(["2026-11-08", "（示例）豆皮", "", "小吃", 60, 480, 8, None])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''%E9%94%80%E5%94%AE%E6%95%B0%E6%8D%AE%E6%A8%A1%E6%9D%BF.xlsx"
        },
    )


async def _plan(db, user, file, store_id, start, end):
    store = _store(user, store_id)
    raw = await file.read()
    return store, raw, *shop.plan(db, store, raw, file.filename or "", start, end)


def _period_out(p: shop.Period) -> dict:
    return {
        "start": p.start.isoformat(),
        "end": p.end.isoformat(),
        "items": len(p.lines),
        "quantity": sum(x.quantity for x in p.lines),
        "amount_fen": sum(x.amount_fen for x in p.lines),
        "replaces": p.replaces is not None,
    }


@router.post("/import/preview")
async def preview(
    file: UploadFile = File(...),
    store_id: int = Form(...),
    start_date: date | None = Form(None),
    end_date: date | None = Form(None),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """认格式、认列、按统计期汇总，不写库。返回的 digest 确认导入时带上。"""
    _, raw, header, periods, new, notes = await _plan(db, user, file, store_id, start_date, end_date)
    lines = [x for p in periods for x in p.lines]
    return {
        "format": header.format,
        "format_name": FORMATS[header.format],
        "header_line": header.line,
        "columns": [FIELDS[k][0] for k in header.columns],
        "periods": [_period_out(p) for p in periods],
        "new_products": new,
        "notes": notes,
        "rows": [
            {
                "line": x.line,
                "day": x.day.isoformat() if x.day else None,
                "name": x.name,
                "category": x.category,
                "quantity": x.quantity,
                "amount_fen": x.amount_fen,
                "stock": x.stock,
            }
            for x in lines[:PREVIEW_ROWS]
        ],
        "total_rows": len(lines),
        "digest": shop.digest(raw),
    }


@router.post("/import")
async def confirm(
    file: UploadFile = File(...),
    store_id: int = Form(...),
    digest: str = Form(...),
    start_date: date | None = Form(None),
    end_date: date | None = Form(None),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """确认导入：文件指纹要和预览时一样。"""
    store, raw, header, periods, _, _ = await _plan(db, user, file, store_id, start_date, end_date)
    if shop.digest(raw) != digest:
        raise HTTPException(400, "文件和预览时的不一样，请重新预览")
    created = shop.apply(db, store, header.format, periods, user.id)
    db.commit()
    return {"periods": len(created), "rows": sum(len(p.lines) for p in periods)}


@router.get("/periods")
def periods(store_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """这家门店导入过的统计期，新的在前。"""
    store = _store(user, store_id)
    rows = db.scalars(
        select(ShopSalesPeriod).where(ShopSalesPeriod.store_id == store.id).order_by(ShopSalesPeriod.start_date.desc())
    )
    return [
        {
            "id": p.id,
            "start": p.start_date.isoformat(),
            "end": p.end_date.isoformat(),
            "source": SOURCES[p.source],
            "items": len(p.sales),
            "quantity": sum(s.quantity for s in p.sales),
            "amount_fen": sum(s.amount_fen for s in p.sales),
            "created_at": iso(p.created_at),
        }
        for p in rows
    ]


def _store_ids(user: MerchantUser) -> list[int]:
    """店员只看自己门店的订单，店长看全部门店的。"""
    return [user.store_id] if user.store_id else [s.id for s in user.merchant.stores]


@router.get("/today")
def today(user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """今天的订单（新的在前）、近 7 天每天的单数和营业额、今天的汇总。商户端经营页、接单管理、接单分析、日报都用它，
    接单管理开着时每隔几秒拉一次。"""
    data = shop.board(db, _store_ids(user))
    return {**data, "orders": [order_for_merchant(o) for o in data["orders"]]}


class ActIn(BaseModel):
    reason: str = ""  # 取消订单的原因


@router.post("/orders/{order_id}/{action}")
def order_act(
    order_id: int, action: str, body: ActIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)
):
    """action：accept 接单 / ready 备好了 / done 完成 / cancel 取消订单（要写原因）。别家、别的门店的单一律 404。"""
    order = db.get(ShopOrder, order_id)
    if not order or order.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这个订单")
    shop.merchant_act(order, action, body.reason)
    db.commit()
    return order_for_merchant(order)


# ---------- 经营分析（D-216） ----------


def _stores(user: MerchantUser, store_id: int | None = None) -> list[MerchantStore]:
    """这个账号能看的门店：店长全部、店员只有自己那家；带了 store_id 的只要那一家（不在范围里 404）。"""
    stores = [user.store] if user.store_id else list(user.merchant.stores)
    if store_id is None:
        return stores
    picked = [s for s in stores if s.id == store_id]
    if not picked:
        raise HTTPException(404, "没有这家门店")
    return picked


def _report(db: Session, user: MerchantUser, kind: str, day: date | None, store_id: int | None) -> dict:
    stores = _stores(user, store_id)
    data = shop_report.report(db, stores, kind, day)
    name = stores[0].name if len(stores) == 1 else user.merchant.name
    return {**data, "text": shop_report.report_text(name, data)}


@router.get("/report")
def report(
    kind: str = Query("day", description="day 日报 / week 周报 / month 月报"),
    day: date | None = Query(None, description="看哪一天所在的那份；不填 = 昨天、上周、上个月"),
    store_id: int | None = None,
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """经营报告（B3-53、B3-54、B5-49、B5-50）：店长看全部门店加总和每家门店的数，店员只看自己门店的。"""
    return _report(db, user, kind, day, store_id)


@router.get("/analysis/products")
def products(store_id: int | None = None, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """爆品与滞销（B4-46）：最近 7 天和再往前 7 天比。"""
    return shop_report.hot_slow(db, [s.id for s in _stores(user, store_id)])


@router.get("/analysis/restock")
def restock(store_id: int | None = None, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """补货建议（B4-47）：每家门店一组，没有库存数据的门店 has_stock 为 false。"""
    return shop_report.restock(db, _stores(user, store_id))


@router.get("/analysis/staffing")
def staffing(store_id: int | None = None, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """排班建议（B4-48）：每家门店工作日、周末各几段，每段几个人。"""
    return [
        {**s, "text": shop_report.staffing_text(s)}
        for s in (shop_report.staffing(db, x) for x in _stores(user, store_id))
    ]


class ManualItemIn(BaseModel):
    name: str = Field(max_length=80)
    quantity: int
    amount_fen: int
    stock: int | None = None


class ManualIn(BaseModel):
    store_id: int
    day: date
    revenue_fen: int
    orders: int
    items: list[ManualItemIn] = Field(default_factory=list, max_length=MANUAL_ITEMS_MAX)


@router.get("/manual")
def manual_get(store_id: int, day: date, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """这一天手工录过的，页面上拿来接着改；没录过返回空。"""
    store = _store(user, store_id)
    p = db.scalar(
        select(ShopSalesPeriod).where(
            ShopSalesPeriod.store_id == store.id,
            ShopSalesPeriod.start_date == day,
            ShopSalesPeriod.end_date == day,
            ShopSalesPeriod.source == "manual",
        )
    )
    if not p:
        return None
    stock = {s.product_id: s.quantity for s in shop_report.stocks_of(db, p)}
    return {
        "day": day.isoformat(),
        "revenue_fen": p.revenue_fen,
        "orders": p.orders,
        "items": [
            {
                "name": x.product.name,
                "quantity": x.quantity,
                "amount_fen": x.amount_fen,
                "stock": stock.get(x.product_id),
            }
            for x in p.sales
        ],
    }


@router.put("/manual")
def manual_put(body: ManualIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """手工录一天的销售（B5-51）：没有收银系统的商户用。同一天再录覆盖上次的。"""
    store = _store(user, body.store_id)
    items = [shop_report.ManualItem(x.name, x.quantity, x.amount_fen, x.stock) for x in body.items]
    p = shop_report.manual(db, store, user.id, body.day, body.revenue_fen, body.orders, items)
    db.commit()
    return {"id": p.id, "day": body.day.isoformat(), "items": len(p.sales)}


def _report_out(r: ShopReport) -> dict:
    return {
        "id": r.id,
        "kind": r.kind,
        "kind_name": REPORT_KINDS[r.kind],
        "start": r.start_date.isoformat(),
        "end": r.end_date.isoformat(),
        "label": r.data.get("label", ""),
        "text": r.text,
        "created_at": iso(r.created_at),
        "read": r.read_at is not None,
    }


@router.get("/reports")
def pushed(user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """每天 8 点推来的报告（B3-55），新的在前，最近 30 份；unread 是没看过的份数。"""
    mine = select(ShopReport).where(ShopReport.merchant_id == user.merchant_id)
    rows = db.scalars(mine.order_by(ShopReport.created_at.desc(), ShopReport.id.desc()).limit(30))
    unread = db.scalar(select(func.count()).select_from(mine.where(ShopReport.read_at.is_(None)).subquery()))
    return {"unread": unread, "items": [_report_out(r) for r in rows]}


@router.post("/reports/{report_id}/read")
def read_report(report_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    r = db.get(ShopReport, report_id)
    if not r or r.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这份报告")
    if r.read_at is None:
        r.read_at = utcnow()
        db.commit()
    return _report_out(r)


# ---------- 和 AI 店长对话（B4-49） ----------

AGENT = "shop-manager"
CHAT_HISTORY_MAX = 12  # 前端带回来的最近几句


class Said(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=4000)


class ChatIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    history: list[Said] = Field(default_factory=list)


@router.post("/chat")
async def chat(body: ChatIn, authorization: str = Header(default=""), user: MerchantUser = Depends(anyone)):
    """商户说一句话 → AI 店长的答复和它查了哪些数。前端只带回之前的问答文字，工具结果不带（模型要用会重新查）。"""
    if not config.DEEPSEEK_API_KEY or not config.SHOP_MANAGER_TOKEN:
        raise HTTPException(503, "AI 店长暂时不能用，请稍后再试")
    agent = load_agent(AGENT)
    history: list[dict[str, Any]] = [h.model_dump() for h in body.history[-CHAT_HISTORY_MAX:]]
    merchant_token = authorization.partition(" ")[2]
    try:
        async with (
            connect_gateway(token=config.SHOP_MANAGER_TOKEN, merchant_token=merchant_token) as gateway,
            httpx.AsyncClient(timeout=60) as http,
        ):

            async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
                return await llm.complete(http, messages, tools)

            reply = await run_turn(agent, history, body.text, gateway=gateway, complete=complete)
    except (httpx.HTTPError, TurnLimitError) as e:
        # 商户看到的是「暂时不能用」；真实原因（网关、模型连不上，模型绕圈）记日志给运营方查
        logger.error("AI 店长对话失败：%s %s", type(e).__name__, e)
        raise HTTPException(502, "AI 店长暂时不能用，请稍后再试") from e
    return {
        "text": reply.text,
        "trace_id": reply.trace_id,
        "tools": [c.name for c in reply.tool_calls],
    }


# ---------- 给 hys_shop MCP 的内部接口（B4-50，docs/mcp-tools/shop.md） ----------


def merchant_user(db: Session, merchant_user_id: int) -> MerchantUser:
    """网关注入的商户账号：要启用、商户能正常使用；不是的 403，和商户端接口一样不给数。"""
    user = db.get(MerchantUser, merchant_user_id)
    if not user or not user.active or not STATUS[user.merchant.status][2]:
        raise HTTPException(403, "这个商户账号现在不能用")
    return user


def owner_only(user: MerchantUser) -> MerchantUser:
    if user.role != "owner":
        raise HTTPException(403, "店员只能看自己门店的经营报告，这个要店长来看")
    return user


@internal.get("/report")
def internal_report(
    merchant_user_id: int,
    kind: str = "day",
    day: date | None = None,
    store_id: int | None = None,
    db: Session = Depends(get_db),
):
    return _report(db, merchant_user(db, merchant_user_id), kind, day, store_id)


@internal.get("/products")
def internal_products(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = owner_only(merchant_user(db, merchant_user_id))
    return shop_report.hot_slow(db, [s.id for s in _stores(user, store_id)])


@internal.get("/restock")
def internal_restock(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = owner_only(merchant_user(db, merchant_user_id))
    return shop_report.restock(db, _stores(user, store_id))


@internal.get("/staffing")
def internal_staffing(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = owner_only(merchant_user(db, merchant_user_id))
    return [
        {**s, "text": shop_report.staffing_text(s)}
        for s in (shop_report.staffing(db, x) for x in _stores(user, store_id))
    ]


@internal.get("/today")
def internal_today(merchant_user_id: int, db: Session = Depends(get_db)):
    """今天的订单汇总和进行中的单（不含居民信息以外的东西，和商户端接单管理看到的一样）。"""
    user = merchant_user(db, merchant_user_id)
    data = shop.board(db, _store_ids(user))
    open_orders = [order_for_merchant(o) for o in data["orders"] if o.status in ORDER_OPEN]
    return {"day": cn_today().isoformat(), "stats": data["stats"], "open": open_orders, "week": data["week"]}


@internal.get("/stores")
def internal_stores(merchant_user_id: int, db: Session = Depends(get_db)):
    user = merchant_user(db, merchant_user_id)
    return {
        "today": cn_today().isoformat(),
        "merchant": user.merchant.name,
        "category": user.merchant.category,
        "role": user.role,
        "stores": [{"id": s.id, "name": s.name, "hours": s.hours, "is_open": s.is_open} for s in _stores(user)],
    }
