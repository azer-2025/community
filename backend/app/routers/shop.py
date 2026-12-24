"""AI 店长 · 销售数据导入（B2-56，docs/rules/shop.md）：店长上传收银系统导出的 Excel / CSV，先预览再导入。商户令牌，店长。

一期不存原文件（file_id 为空），只存认出来的数据；要留原文件时再接对象存储。
周边好店的订单（D-215）：今天的订单和汇总、接单 / 备好 / 完成 / 取消，店长、店员都能用，店员只看自己门店的。
经营分析（D-216）：日报、周报、月报店长店员都能看（店员只看自己门店的，B4-51）；爆品滞销、补货、排班、手工录入、
推送来的报告只给店长；和 AI 店长对话（shop-manager 智能体，经 MCP 网关调 hys_shop）店长店员都能用。
优惠券（D-219）：店长发券、停发，店员只能看（自己门店的和发给全部门店的）；运营端经内部接口看全部商户的券。
社区（D-220）：店长店员以门店身份在邻里社区发帖、在跟本店有关的帖子下回复（店员只能用本门店），帖子评论就是 A 的邻里社区的。
改数据、发内容的接口提交前记一条操作日志（D-221，services/merchant_log.py）。
预约排号（D-222）：店长开排号、开预约、设时段；店长店员叫号、标到店过号、标预约到店没来、取消预约（写原因）。
内部接口 /api/internal/shop/* 给 hys_shop MCP 用，按网关注入的商户账号查，权限和商户端接口一样。
"""

import io
import logging
from datetime import date
from typing import Any

import httpx
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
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
from ..ai.meter import meter as ai_meter
from ..db import SessionLocal, get_db
from ..models.marketing import MarketingContent
from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.shop import (
    MerchantFeedback,
    ShopBooking,
    ShopCoupon,
    ShopNotice,
    ShopOrder,
    ShopProduct,
    ShopQueue,
    ShopReport,
    ShopSalesPeriod,
)
from ..rules.community import BODY_MAX, COMMENT_MAX, IMAGES_MAX, PHOTO_MAX_MB, TITLE_MAX, TOPICS
from ..rules.marketing import BRIEF_MAX, CHANNELS
from ..rules.merchant import ROLES, STATUS
from ..rules.shop import (
    APP_FEEDBACK_MAX,
    APP_FEEDBACK_TAGS,
    BOOK_DAYS,
    CHAT_IMAGE_NOTE_MAX,
    COUPON_ACTIVE_MAX,
    COUPON_CUT_MAX_FEN,
    COUPON_DAYS_MAX,
    COUPON_TOTAL_MAX,
    FEEDBACK_KINDS,
    FEEDBACK_REASONS,
    FEEDBACK_TEXT_MAX,
    FIELDS,
    FORMATS,
    IMPORT_MAX_MB,
    LEDGER_FIELDS,
    LEDGERS,
    MANUAL_ITEMS_MAX,
    ORDER_OPEN,
    PRICE_MAX_FEN,
    PRODUCT_CATEGORY_MAX,
    PRODUCT_DESCRIPTION_MAX,
    PRODUCT_GALLERY_MAX,
    PRODUCT_NAME_MAX,
    REPORT_KINDS,
    SLOT_CAPACITY_MAX,
    SLOT_MINUTES,
    SOURCES,
    STORE_POSTS_PER_DAY,
)
from ..serial import community as community_out
from ..serial.marketing import content_out
from ..serial.shop import (
    booking_for_merchant,
    booking_setting_out,
    community_comment_for_merchant,
    community_post_for_merchant,
    coupon_for_merchant,
    order_for_merchant,
    queue_for_merchant,
    review_for_merchant,
    review_photo_ids,
    rule_text,
)
from ..services import (
    community,
    marketing,
    menu,
    nearby,
    photos,
    shop,
    shop_agent,
    shop_booking,
    shop_community,
    shop_coupon,
    shop_live,
    shop_media,
    shop_notify,
    shop_report,
    shop_review,
)
from ..services import credit as credit_service
from ..services import merchant_log as log
from ..services.merchant import require_merchant
from ..services.storage import start_upload
from ..storage import client as storage_client
from ..storage.buckets import BUCKETS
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
        "ledgers": LEDGERS,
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
        "revenue_fen": p.revenue_fen,
        "orders": p.orders,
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
    ledger = header.format in LEDGERS
    return {
        "format": header.format,
        "format_name": SOURCES[header.format],
        "kind": "ledger" if ledger else "items",  # ledger 收款流水：没有商品行，看 periods 里每天的营业额、笔数
        "header_line": header.line,
        "columns": [(LEDGER_FIELDS if ledger else FIELDS)[k][0] for k in header.columns],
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
        "total_rows": sum(p.orders or 0 for p in periods) if ledger else len(lines),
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
    if header.format in LEDGERS:
        rows = sum(p.orders or 0 for p in periods)
        detail = f"{LEDGERS[header.format]}，{len(created)} 天、{rows} 笔"
    else:
        rows = sum(len(p.lines) for p in periods)
        detail = f"{FORMATS[header.format]}，{len(created)} 天、{rows} 行"
    log.add(db, user, "sales_import", store.name, detail, store.id)
    db.commit()
    return {"periods": len(created), "rows": rows}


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
            "revenue_fen": p.revenue_fen,
            "orders": p.orders,
            "created_at": iso(p.created_at),
        }
        for p in rows
    ]


def _store_ids(user: MerchantUser) -> list[int]:
    """店员只看自己门店的订单，店长看全部门店的。"""
    return [user.store_id] if user.store_id else [s.id for s in user.merchant.stores]


@router.get("/events")
def events(request: Request, user: MerchantUser = Depends(anyone)):
    """本店商品、订单、评价、排号、预约的实时事件流（SSE，docs/rules/shop.md「实时同步」）。"""
    return shop_live.stream_response(request, _store_ids(user))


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
    if action == "cancel":
        shop.cancel_side_effects(db, order, "merchant")  # 线上付过的原路退（D-235）
    shop_notify.order_changed(db, order, action)  # 居民端「消息」里收到（D-229）
    detail = f"原因：{order.cancel_reason}" if action == "cancel" else ""
    log.add(db, user, f"order_{action}", f"{order.store.name} {f'{order.day_no} 号'}", detail, order.store_id)
    db.commit()
    shop_live.publish("order", order.store_id)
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
    log.add(db, user, "sales_manual", store.name, f"{body.day.isoformat()}，{len(items)} 样商品", store.id)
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


# ---------- 商品管理（D-218，docs/rules/shop.md「商品管理」）：店长按门店管 ----------


def _yuan(fen: int | None) -> str:
    return "没定价" if fen is None else f"¥{fen / 100:.2f}"


def _product_out(p: ShopProduct, links: dict[int, str]) -> dict:
    return {
        "id": p.id,
        "store_id": p.store_id,
        "name": p.name,
        "category": p.category,
        "price_fen": p.price_fen,
        "active": p.active,
        "description": p.description,
        "photo_id": p.photo_id,
        "thumb_id": p.thumb_id,
        "photo": links.get(p.photo_id) if p.photo_id else None,
        "thumb": links.get(p.thumb_id) if p.thumb_id else None,
        "gallery": [
            {
                "photo_id": item.get("photo_id"),
                "thumb_id": item.get("thumb_id"),
                "photo": links.get(item.get("photo_id")),
                "thumb": links.get(item.get("thumb_id")),
            }
            for item in (p.gallery or [])
            if isinstance(item, dict)
        ],
    }


def _product_links(db: Session, rows: list[ShopProduct]) -> dict[int, str]:
    ids: set[int] = set()
    for p in rows:
        ids.update(i for i in (p.photo_id, p.thumb_id) if i)
        for item in p.gallery or []:
            if isinstance(item, dict):
                ids.update(i for i in (item.get("photo_id"), item.get("thumb_id")) if i)
    return photos.link_map(db, shop_media.SERVICE, list(ids))


@router.get("/products")
def product_list(store_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """一家门店的全部商品（在售的在前，再按分类）。"""
    rows = db.scalars(select(ShopProduct).where(ShopProduct.store_id == _store(user, store_id).id)).all()
    links = _product_links(db, rows)
    return [_product_out(p, links) for p in sorted(rows, key=lambda p: (not p.active, p.category, p.id))]


def _product_fields(p: ShopProduct, name: str | None, category: str | None, price_fen: int | None) -> None:
    if name is not None:
        name = name.strip()
        if not name or len(name) > PRODUCT_NAME_MAX:
            raise HTTPException(400, f"商品名要填，{PRODUCT_NAME_MAX} 个字以内")
        p.name = name
    if category is not None:
        if len(category.strip()) > PRODUCT_CATEGORY_MAX:
            raise HTTPException(400, f"分类 {PRODUCT_CATEGORY_MAX} 个字以内")
        p.category = category.strip()
    if price_fen is not None and not 1 <= price_fen <= PRICE_MAX_FEN:
        raise HTTPException(400, f"单价要在 0.01～{PRICE_MAX_FEN // 100} 元之间")
    if price_fen is not None:
        p.price_fen = price_fen


def _set_description(p: ShopProduct, description: str | None) -> bool:
    if description is None:
        return False
    description = description.strip()
    if len(description) > PRODUCT_DESCRIPTION_MAX:
        raise HTTPException(400, f"详情描述最多 {PRODUCT_DESCRIPTION_MAX} 个字")
    changed = p.description != description
    p.description = description
    return changed


def _no_same_name(db: Session, p: ShopProduct) -> None:
    same = db.scalar(
        select(ShopProduct.id).where(
            ShopProduct.store_id == p.store_id, ShopProduct.name == p.name, ShopProduct.id != (p.id or 0)
        )
    )
    if same:
        raise HTTPException(409, f"这家店已经有「{p.name}」了")


class PhotoRef(BaseModel):
    """「拍商品」存好的照片（POST /products/photo 返回的大图、缩略图编号）。"""

    photo_id: int
    thumb_id: int


def _set_photo(db: Session, user: MerchantUser, p: ShopProduct, ref: PhotoRef | None) -> bool:
    if ref is None:
        return False
    large, thumb = shop_media.own_photo(db, user, ref.photo_id, ref.thumb_id)
    changed = (p.photo_id, p.thumb_id) != (large.id, thumb.id)
    p.photo_id, p.thumb_id = large.id, thumb.id
    return changed


def _set_gallery(db: Session, user: MerchantUser, p: ShopProduct, refs: list[PhotoRef] | None) -> bool:
    """封面之外的轮播图；传空列表是清空。每张必须是这个店长自己拍的。"""
    if refs is None:
        return False
    if len(refs) > PRODUCT_GALLERY_MAX:
        raise HTTPException(400, f"轮播图最多 {PRODUCT_GALLERY_MAX} 张")
    shots = []
    seen: set[int] = set()
    for ref in refs:
        if ref.photo_id in seen:
            continue
        large, thumb = shop_media.own_photo(db, user, ref.photo_id, ref.thumb_id)
        if (large.id, thumb.id) == (p.photo_id, p.thumb_id):
            continue
        seen.add(large.id)
        shots.append({"photo_id": large.id, "thumb_id": thumb.id})
    changed = shots != (p.gallery or [])
    p.gallery = shots
    return changed


def _promote_gallery_cover(p: ShopProduct) -> None:
    """只传了轮播图、没有封面时，拿第一张当封面，列表和详情都看得到图。"""
    if p.photo_id is None and p.gallery:
        first = p.gallery.pop(0)
        p.photo_id, p.thumb_id = first["photo_id"], first["thumb_id"]


class ProductIn(BaseModel):
    store_id: int
    name: str
    category: str = ""
    price_fen: int | None = None
    photo: PhotoRef | None = None
    description: str = ""
    gallery: list[PhotoRef] = Field(default_factory=list)


@router.post("/products", status_code=201)
def add_product(body: ProductIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    p = ShopProduct(store_id=_store(user, body.store_id).id, name="", category="")
    _product_fields(p, body.name, body.category, body.price_fen)
    _set_description(p, body.description)
    _no_same_name(db, p)
    _set_photo(db, user, p, body.photo)
    _set_gallery(db, user, p, body.gallery)
    _promote_gallery_cover(p)
    db.add(p)
    detail = f"{p.category or '没分类'}，{_yuan(p.price_fen)}"
    if p.photo_id:
        detail += "，带照片"
    if p.gallery:
        detail += f"，{len(p.gallery)} 张轮播图"
    log.add(db, user, "product_add", p.name, detail, p.store_id)
    db.commit()
    shop_live.publish("product", p.store_id)
    return _product_out(p, _product_links(db, [p]))


@router.post("/products/photo", status_code=201)
def product_photo(
    file: UploadFile = File(...),
    user: MerchantUser = Depends(owner),
    db: Session = Depends(get_db),
):
    """拍商品（D-225）：照片压成大图、缩略图存起来，返回编号和链接；加商品、改商品时带上编号才挂到商品上。"""
    shot = shop_media.save_photo(db, user, file.file.read(), file.filename or "")
    db.commit()
    links = photos.link_map(db, shop_media.SERVICE, [shot.large.id, shot.thumb.id])
    return {
        "photo_id": shot.large.id,
        "thumb_id": shot.thumb.id,
        "photo": links[shot.large.id],
        "thumb": links[shot.thumb.id],
    }


@router.post("/products/recognize")
def product_recognize(body: PhotoRef, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """看图认商品：商品名、分类、价签上的价格，填进「加商品」给店长改。认不出的字段是空的。"""
    large, _ = shop_media.own_photo(db, user, body.photo_id, body.thumb_id)
    data = storage_client.read(BUCKETS[shop_media.SERVICE], large.key)
    with httpx.Client(timeout=60) as http:
        guess = shop_media.recognize_product(http, db, data)
    db.commit()  # 记模型用量
    taken = None
    if guess.name:
        taken = db.scalar(
            select(ShopProduct.id).where(
                ShopProduct.store_id.in_([s.id for s in user.merchant.stores]), ShopProduct.name == guess.name
            )
        )
    return {"name": guess.name, "category": guess.category, "price_fen": guess.price_fen, "same_name_id": taken}


class ProductEdit(BaseModel):
    name: str | None = None
    category: str | None = None
    price_fen: int | None = None
    active: bool | None = None
    photo: PhotoRef | None = None
    description: str | None = None
    gallery: list[PhotoRef] | None = None


@router.put("/products/{product_id}")
def edit_product(
    product_id: int, body: ProductEdit, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)
):
    """改名字、分类、单价，上架下架。已经下的单按下单时的名字和价格，不受影响。"""
    p = db.get(ShopProduct, product_id)
    if not p or p.store_id not in {s.id for s in user.merchant.stores}:
        raise HTTPException(404, "没有这个商品")
    before = (p.name, p.category, p.price_fen, p.active)
    with db.no_autoflush:
        _product_fields(p, body.name, body.category, body.price_fen)
        _no_same_name(db, p)
    description_changed = _set_description(p, body.description)
    if body.active is not None:
        p.active = body.active
    new_photo = _set_photo(db, user, p, body.photo)
    gallery_changed = _set_gallery(db, user, p, body.gallery)
    _promote_gallery_cover(p)
    changed = [
        f"{label} {old} → {new}"
        for label, old, new in (
            ("名字", before[0], p.name),
            ("分类", before[1] or "没分类", p.category or "没分类"),
            ("单价", _yuan(before[2]), _yuan(p.price_fen)),
        )
        if old != new
    ]
    if before[3] != p.active:
        changed.append("上架" if p.active else "下架")
    if new_photo:
        changed.append("换了照片")
    if description_changed:
        changed.append("改了详情描述")
    if gallery_changed:
        changed.append("换了轮播图")
    if changed:
        log.add(db, user, "product_edit", p.name, "，".join(changed), p.store_id)
    db.commit()
    shop_live.publish("product", p.store_id)
    return _product_out(p, _product_links(db, [p]))


# ---------- 优惠券（D-219） ----------


def _coupons_out(db: Session, rows: list[ShopCoupon]) -> list[dict]:
    stats = shop_coupon.stats(db, rows)
    out = []
    for c in rows:
        key = shop_coupon.state(c, stats[c.id]["claimed"])
        out.append(coupon_for_merchant(c, key, shop_coupon.state_name(key), stats[c.id]))
    return out


@router.get("/coupons")
def coupons(user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """这个商户发过的券，新的在前；店员只看自己门店的和发给全部门店的。limits 给发券表单用。"""
    rows = shop_coupon.of_merchant(db, user.merchant_id)
    if user.store_id:
        rows = [c for c in rows if c.store_id in (None, user.store_id)]
    return {
        "items": _coupons_out(db, rows),
        "limits": {
            "cut_max_fen": COUPON_CUT_MAX_FEN,
            "total_max": COUPON_TOTAL_MAX,
            "days_max": COUPON_DAYS_MAX,
            "active_max": COUPON_ACTIVE_MAX,
        },
    }


class CouponIn(BaseModel):
    store_id: int | None = Field(None, description="不填 = 全部门店都能用")
    threshold_fen: int = Field(description="满多少（分），0 = 无门槛")
    cut_fen: int
    total: int
    start_on: date
    end_on: date


@router.post("/coupons", status_code=201)
def add_coupon(body: CouponIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    c = shop_coupon.create(
        db, user, body.store_id, body.threshold_fen, body.cut_fen, body.total, body.start_on, body.end_on
    )
    where = c.store.name if c.store else "全部门店"
    log.add(db, user, "coupon_add", rule_text(c), f"{where}，{c.total} 张，{c.start_on}～{c.end_on}", c.store_id)
    db.commit()
    return _coupons_out(db, [c])[0]


@router.post("/coupons/{coupon_id}/stop")
def stop_coupon(coupon_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """停发：不能再领，已经领了的照常能用到截止日。"""
    c = db.get(ShopCoupon, coupon_id)
    if not c or c.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这张券")
    shop_coupon.stop(c)
    log.add(db, user, "coupon_stop", rule_text(c), c.store.name if c.store else "全部门店", c.store_id)
    db.commit()
    return _coupons_out(db, [c])[0]


# ---------- 和 AI 店长对话（B4-49） ----------

AGENT = "shop-manager"


class ChatIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    chat_id: int | None = Field(None, description="接着哪段对话说；不带 = 新对话")
    image_note: str = Field(
        "", max_length=CHAT_IMAGE_NOTE_MAX, description="随这句话发的图里有什么（POST /chat/image）"
    )
    store_id: int | None = Field(None, description="对话里选的当前门店：没说哪家店时按这家查")


def _said(user: MerchantUser, body: ChatIn) -> str:
    """交给 AI 店长的这句话：前面补上图里有什么、当前门店（店长看得到的是自己打的字和图）。"""
    head = []
    if body.store_id is not None:
        store = _store(user, body.store_id)
        head.append(f"（当前门店：{store.name}，门店编号 {store.id}；没说哪家店就按这家查）")
    if body.image_note.strip():
        head.append(f"（店长发了一张图，图里是：{body.image_note.strip()}）")
    return "\n".join([*head, body.text])


@router.post("/chat")
async def chat(
    body: ChatIn,
    authorization: str = Header(default=""),
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """商户说一句话 → AI 店长的答复（D-217）。对话存在中台（连工具调用和结果），下一句带 chat_id 接着说。

    返回：答复、查了什么（steps）、这句话写过的草稿（drafts，商户点确认才发出去）。
    """
    if not config.DEEPSEEK_API_KEY or not config.SHOP_MANAGER_TOKEN:
        raise HTTPException(503, "AI 店长暂时不能用，请稍后再试")
    agent = load_agent(AGENT)
    said = _said(user, body)
    session = shop_agent.chat_of(db, user, body.chat_id)
    history = list(session.messages)
    db.rollback()  # 等模型和工具时不占着事务：工具经中台内部接口写草稿，答完重新读
    merchant_token = authorization.partition(" ")[2]
    try:
        async with (
            connect_gateway(token=config.SHOP_MANAGER_TOKEN, merchant_token=merchant_token) as gateway,
            httpx.AsyncClient(timeout=60) as http,
        ):

            async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
                return await llm.complete(http, messages, tools)

            # 记这一轮花掉多少模型调用（D-243）：商户端成本的大头，P0 计量漏了这块定价会偏低。
            # 用单独的会话写 ai_call，不搅请求这边的事务（上面刚 rollback，等模型时也没挂着事务）。
            meter_db = SessionLocal()
            credit_db = SessionLocal()
            charge = None
            try:
                # 先冻结积分（D-248）：余额不够就不烧模型钱，直接告诉商户
                try:
                    charge = credit_service.charge(credit_db, user.merchant_id, "ai_chat", ref_type="shop_chat")
                except credit_service.InsufficientCredits as e:
                    raise HTTPException(
                        402,
                        {
                            "code": "insufficient_credits",
                            "message": f"积分不够了（需要 {e.need}，还剩 {e.have}），下月 1 号会自动补",
                            "need": e.need,
                            "have": e.have,
                        },
                    ) from e
                with ai_meter(meter_db, caller="shop", merchant=user.merchant, action="shop.ask"):
                    reply = await run_turn(agent, history, said, gateway=gateway, complete=complete)
                if charge.hold is not None:
                    credit_service.confirm(credit_db, charge.hold.id)
            except BaseException:
                if charge is not None and charge.hold is not None:
                    credit_service.release(credit_db, charge.hold.id, note="对话失败，已退回")
                raise
            finally:
                meter_db.close()
                credit_db.close()
    except (httpx.HTTPError, TurnLimitError, TimeoutError) as e:
        # 商户看到的是「暂时不能用」；真实原因（网关、模型连不上，模型绕圈，超时）记日志给运营方查
        logger.error("AI 店长对话失败：%s %s", type(e).__name__, e)
        raise HTTPException(502, "AI 店长暂时不能用，请稍后再试") from e
    shop_agent.save(db, session, reply.history)
    db.commit()
    return {
        "chat_id": session.id,
        "text": reply.text,
        "trace_id": reply.trace_id,
        "tools": [c.name for c in reply.tool_calls],
        "steps": list(dict.fromkeys(shop_agent.TOOL_NAMES.get(c.name, c.name) for c in reply.tool_calls)),
        "drafts": shop_agent.cards(db, user, reply.tool_calls),
    }


@router.post("/chat/image")
def chat_image(file: UploadFile = File(...), user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """发图片（D-225）：看图模型先说图里有什么，前端随下一句话带上（image_note）交给 AI 店长。图不存。"""
    with httpx.Client(timeout=60) as http:
        note = shop_media.describe_for_chat(http, db, file.file.read())
    db.commit()  # 记模型用量
    return {"note": note}


@router.post("/voice")
def voice(file: UploadFile = File(...), user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """说话（D-225）：一段录音转成文字，前端填进输入框（语音对话时直接发）。录音不存。"""
    with httpx.Client(timeout=120) as http:
        text = shop_media.transcribe(http, db, file.file.read(), file.filename or "")
    db.commit()
    return {"text": text}


class FeedbackIn(BaseModel):
    good: bool
    reason: str = ""
    text: str = Field("", max_length=FEEDBACK_TEXT_MAX)
    trace_id: str = Field("", max_length=64)
    reply: str = Field("", max_length=4000)


@router.post("/chat/{chat_id}/feedback", status_code=201)
def chat_feedback(chat_id: int, body: FeedbackIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """对一次答复点「有帮助」「回答不对」（D-225）：回答不对要选原因。存下来给运营方对着追踪号查。"""
    chat = shop_agent.chat_of(db, user, chat_id)
    if not body.good and body.reason not in FEEDBACK_REASONS:
        raise HTTPException(400, f"选一个原因：{'、'.join(FEEDBACK_REASONS)}")
    db.add(
        MerchantFeedback(
            kind="answer",
            chat_id=chat.id,
            merchant_user_id=user.id,
            trace_id=body.trace_id,
            good=body.good,
            reason="" if body.good else body.reason,
            text=body.text.strip(),
            reply=body.reply,
        )
    )
    db.commit()
    return {"ok": True}


# ---------- 社区（D-220，docs/rules/shop.md「社区动态与回复」） ----------


def _community_posts(db: Session, posts: list) -> list[dict]:
    people = community.profiles(db, [p.author for p in posts])
    covers = photos.link_map(db, community.SERVICE, [p.images[0].thumb_id for p in posts if p.images])
    waiting = shop_community.waiting(db, posts)
    return [
        community_post_for_merchant(
            p,
            community_out.post_author(p, people),
            {"url": covers[p.images[0].thumb_id], "w": p.images[0].width, "h": p.images[0].height}
            if p.images
            else None,
            p.id in waiting,
        )
        for p in posts
    ]


def _community_detail(db: Session, post) -> dict:
    rows = community.comments(db, post)
    people = community.profiles(db, [post.author, *(c.author for c in rows)])
    authors = {c.id: community_out.comment_author(c, post, people) for c in rows}
    large = photos.links(db, community.SERVICE, [i.file_id for i in post.images])
    thumbs = photos.links(db, community.SERVICE, [i.thumb_id for i in post.images])
    return {
        **_community_posts(db, [post])[0],
        "body": post.body,
        "photos": [
            {"url": u, "thumb": t, "w": i.width, "h": i.height}
            for i, u, t in zip(post.images, large, thumbs, strict=True)
        ],
        "comment_list": [
            community_comment_for_merchant(
                c, authors[c.id], authors[c.reply_to]["nickname"] if c.reply_to in authors else None
            )
            for c in rows
        ],
    }


@router.get("/community/meta")
def community_meta(user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """发帖要用的：话题、能用哪些门店（店员只有本门店）、各项上限，以及标签上的数（提到本店的、待回复的）。"""
    return {
        "topics": TOPICS,
        "stores": [{"id": s.id, "name": s.name} for s in shop_community.stores_of(user)],
        "limits": {
            "title": TITLE_MAX,
            "body": BODY_MAX,
            "images": IMAGES_MAX,
            "comment": COMMENT_MAX,
            "photo_mb": PHOTO_MAX_MB,
            "per_day": STORE_POSTS_PER_DAY,
        },
        "counts": shop_community.counts(db, user),
    }


class CommunityUploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/community/uploads")
def community_upload(body: CommunityUploadIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """申请直传一张帖子照片（和居民发帖同一个桶，格式、大小在这一步查）。"""
    uploader = shop_community.uploader_of(user)
    return start_upload(db, community.SERVICE, body.filename, body.content_type, body.size, uploader)


@router.get("/community/posts")
def community_posts(
    who: str = Query("store", description="store 本店发的 / resident 居民提到本店的"),
    store_id: int | None = None,
    before: int | None = Query(None, description="上一页最后一条的编号"),
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    posts = shop_community.posts_of(db, user, who, store_id, before)
    items = _community_posts(db, posts)
    db.commit()  # 第一次出现的居民建了社区资料
    return {"items": items, "next": posts[-1].id if len(posts) == 20 else None}


class CommunityPostIn(BaseModel):
    store_id: int
    title: str = Field(max_length=TITLE_MAX)
    body: str = Field(default="", max_length=BODY_MAX)
    topic: str
    file_ids: list[int] = Field(max_length=IMAGES_MAX)


@router.post("/community/posts", status_code=201)
def community_add_post(body: CommunityPostIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """以门店身份发一条帖子：居民的帖子流里能看到，标「商家」。违禁词 400，今天发满了 409。"""
    post = shop_community.create(db, user, body.store_id, body.title, body.body, body.topic, body.file_ids)
    log.add(db, user, "post_add", post.title, post.store.name, post.store_id)
    db.commit()
    db.refresh(post)
    if post.image_check == "pending":
        community.kick_image_check()
    return _community_detail(db, post)


@router.get("/community/posts/{post_id}")
def community_post(post_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    data = _community_detail(db, shop_community.get_post(db, user, post_id))
    db.commit()
    return data


@router.delete("/community/posts/{post_id}", status_code=204)
def community_delete_post(post_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    post = shop_community.get_post(db, user, post_id)
    log.add(db, user, "post_delete", post.title, post.store.name, post.store_id)
    shop_community.delete_post(db, user, post)


class CommunityCommentIn(BaseModel):
    body: str = Field(max_length=COMMENT_MAX)
    reply_to: int | None = None


@router.post("/community/posts/{post_id}/comments")
def community_comment(
    post_id: int, body: CommunityCommentIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)
):
    """以门店身份回复（只能在本店发的、提到本店的帖子下面）。返回整条帖子和全部评论。"""
    post = shop_community.get_post(db, user, post_id)
    log.add(db, user, "post_reply", post.title, body.body, post.store_id)
    shop_community.comment(db, user, post, body.body, body.reply_to)
    return _community_detail(db, post)


@router.delete("/community/comments/{comment_id}", status_code=204)
def community_delete_comment(comment_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    c, post = shop_community.own_comment(db, user, comment_id)
    log.add(db, user, "reply_delete", post.title, c.body, post.store_id)
    community.drop_comment(db, c, post)


# ---------- 预约排号（D-222，docs/rules/shop.md「预约排号」） ----------


def _booking_page(db: Session, user: MerchantUser, store: MerchantStore, day: date) -> dict:
    queue = shop_booking.queue_today(db, store)
    return {
        "stores": [{"id": s.id, "name": s.name} for s in _stores(user)],
        "store_id": store.id,
        "setting": booking_setting_out(shop_booking.setting_of(db, store)),
        "limits": {"slot_minutes": SLOT_MINUTES, "capacity_max": SLOT_CAPACITY_MAX, "book_days": BOOK_DAYS},
        "queue": [queue_for_merchant(t) for t in queue],
        "days": [d.isoformat() for d in shop_booking.book_days()],
        "day": day.isoformat(),
        "slots": shop_booking.availability(db, store, day),
        "bookings": [booking_for_merchant(b) for b in shop_booking.bookings_on(db, store, day)],
    }


@router.get("/booking")
def booking_page(
    store_id: int | None = None,
    day: date | None = Query(None, description="看哪天的预约，默认今天"),
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """一家门店的排号（今天的）、预约（某一天的）和设置；店员只看本门店。"""
    store = _stores(user, store_id)[0]
    return _booking_page(db, user, store, day or cn_today())


class BookingSettingIn(BaseModel):
    queue_on: bool
    booking_on: bool
    slot_minutes: int
    slot_capacity: int


@router.put("/booking/{store_id}/setting")
def booking_setting(
    store_id: int, body: BookingSettingIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)
):
    store = _store(user, store_id)
    s = shop_booking.save_setting(db, store, body.queue_on, body.booking_on, body.slot_minutes, body.slot_capacity)
    parts = [
        "排号开" if s.queue_on else "排号关",
        f"预约开（每格 {s.slot_minutes} 分钟、{s.slot_capacity} 位）" if s.booking_on else "预约关",
    ]
    log.add(db, user, "booking_setting", store.name, "，".join(parts), store.id)
    db.commit()
    shop_live.publish("queue", store.id)
    shop_live.publish("booking", store.id)
    return _booking_page(db, user, store, cn_today())


@router.post("/booking/{store_id}/call")
def queue_call(store_id: int, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """叫下一位：号码最小的「等叫号」。"""
    store = _stores(user, store_id)[0]
    shop_notify.queue_called(db, shop_booking.call_next(db, store))
    db.commit()
    shop_live.publish("queue", store.id)
    return _booking_page(db, user, store, cn_today())


class ReasonIn(BaseModel):
    reason: str = ""


@router.post("/queue/{ticket_id}/{action}")
def queue_act(ticket_id: int, action: str, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """serve 到店了 / skip 过号（docs/rules/shop.md「排号操作」）。"""
    t = db.get(ShopQueue, ticket_id)
    if not t or t.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这个号")
    shop_booking.queue_act(t, action)
    db.commit()
    shop_live.publish("queue", t.store_id)
    return _booking_page(db, user, t.store, cn_today())


@router.post("/bookings/{booking_id}/{action}")
def booking_act(
    booking_id: int, action: str, body: ReasonIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)
):
    """arrive 到店了 / no_show 没来 / cancel 取消预约（要写原因，居民看得到）。"""
    b = db.get(ShopBooking, booking_id)
    if not b or b.store_id not in _store_ids(user):
        raise HTTPException(404, "没有这个预约")
    shop_booking.booking_act(b, action, body.reason)
    if action == "cancel":
        shop_notify.booking_cancelled(db, b)
        log.add(
            db,
            user,
            "booking_cancel",
            f"{b.store.name} {b.day.month}月{b.day.day}日 {b.slot}",
            b.cancel_reason,
            b.store_id,
        )
    db.commit()
    shop_live.publish("booking", b.store_id)
    return _booking_page(db, user, b.store, b.day)


# ---------- 评价（D-217） ----------


@router.get("/reviews")
def reviews(
    stars_max: int | None = None,
    unreplied: bool = False,
    store_id: int | None = None,
    user: MerchantUser = Depends(anyone),
    db: Session = Depends(get_db),
):
    """最近 30 天的评价和汇总；店员只看自己门店的。"""
    return _reviews(db, user, store_id, stars_max, unreplied)


def _reviews(db: Session, user: MerchantUser, store_id: int | None, stars_max: int | None, unreplied: bool) -> dict:
    """两处来的评价（线上下单、到店买单，D-224）一起，带汇总。"""
    ids = [s.id for s in _stores(user, store_id)]
    rows = shop_review.listing(db, ids, stars_max=stars_max, unreplied=unreplied)
    links = photos.link_map(db, nearby.SERVICE, review_photo_ids(rows))
    return {"summary": shop_review.summary(db, ids), "items": [review_for_merchant(r, links) for r in rows]}


def _review(db: Session, user: MerchantUser, source: str, review_id: int) -> shop_review.Review:
    r = shop_review.get(db, source, review_id)
    if not r or shop_review.store_id_of(r) not in _store_ids(user):
        raise HTTPException(404, "没有这条评价")
    return r


def _review_out(db: Session, r: shop_review.Review) -> dict:
    return review_for_merchant(r, photos.link_map(db, nearby.SERVICE, review_photo_ids([r])))


class TextIn(BaseModel):
    text: str = Field(max_length=1000)


@router.post("/reviews/{source}/{review_id}/reply")
def reply_review(
    source: str, review_id: int, body: TextIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)
):
    """店长回复（AI 店长拟的草稿也是从这里确认发出），居民就看得到了。source：shop 线上下单 / nearby 到店买单。"""
    r = _review(db, user, source, review_id)
    first = r.reply_at is None
    shop_review.reply(r, body.text, user)
    shop_notify.review_replied(db, r, first)
    out = _review_out(db, r)
    log.add(
        db,
        user,
        "review_reply",
        f"{out['store']} {out['source_name']}（{out['order_no']}）的 {out['stars']} 星评价",
        r.reply,
        out["store_id"],
    )
    db.commit()
    shop_live.publish("review", out["store_id"])
    return out


# ---------- 店内通知（D-217） ----------


@router.get("/notices")
def notices(user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    return [shop_agent.notice_out(db, n) for n in shop_agent.notices_for(db, user)]


def _notice(db: Session, user: MerchantUser, notice_id: int) -> ShopNotice:
    n = db.get(ShopNotice, notice_id)
    if not n or n.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这条通知")
    return n


@router.put("/notices/{notice_id}")
def edit_notice(notice_id: int, body: TextIn, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """发送前店长自己改一改。"""
    n = _notice(db, user, notice_id)
    shop_agent.draft_notice(db, user, body.text, n.store, n.id)
    db.commit()
    return shop_agent.notice_out(db, n)


@router.post("/notices/{notice_id}/send")
def send_notice(notice_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    n = _notice(db, user, notice_id)
    shop_agent.send_notice(db, n)
    log.add(db, user, "notice_send", n.store.name if n.store else "全部门店", n.text, n.store_id)
    db.commit()
    return shop_agent.notice_out(db, n)


@router.delete("/notices/{notice_id}", status_code=204)
def drop_notice(notice_id: int, user: MerchantUser = Depends(owner), db: Session = Depends(get_db)):
    """不要了的草稿删掉；发出去的删不了。"""
    n = _notice(db, user, notice_id)
    if n.status != "draft":
        raise HTTPException(409, "发出去的通知删不了")
    db.delete(n)
    db.commit()


# ---------- 给 hys_shop MCP 的内部接口（B4-50，docs/mcp-tools/shop.md） ----------


def merchant_user(db: Session, merchant_user_id: int) -> MerchantUser:
    """网关注入的商户账号：要启用、商户能正常使用；不是的 403，和商户端接口一样不给数。"""
    user = db.get(MerchantUser, merchant_user_id)
    if not user or not user.active or not STATUS[user.merchant.status][2]:
        raise HTTPException(403, "这个商户账号现在不能用")
    return user


def opened(user: MerchantUser, key: str) -> MerchantUser:
    """工具对应的商户端服务运营端停发了，AI 店长不用（D-139，services/menu.py）；运营端连不上 502。"""
    menu.need_merchant_service(key)
    return user


def owner_only(user: MerchantUser) -> MerchantUser:
    if user.role != "owner":
        raise HTTPException(403, "这个要店长来，店员只能查自己门店的报告、今天的订单、商品和评价")
    return user


@internal.get("/report")
def internal_report(
    merchant_user_id: int,
    kind: str = "day",
    day: date | None = None,
    store_id: int | None = None,
    db: Session = Depends(get_db),
):
    return _report(db, opened(merchant_user(db, merchant_user_id), "biz_report"), kind, day, store_id)


@internal.get("/products")
def internal_products(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = opened(owner_only(merchant_user(db, merchant_user_id)), "analysis")
    return shop_report.hot_slow(db, [s.id for s in _stores(user, store_id)])


@internal.get("/restock")
def internal_restock(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = opened(owner_only(merchant_user(db, merchant_user_id)), "restock")
    return shop_report.restock(db, _stores(user, store_id))


@internal.get("/staffing")
def internal_staffing(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    user = opened(owner_only(merchant_user(db, merchant_user_id)), "staffing")
    return [
        {**s, "text": shop_report.staffing_text(s)}
        for s in (shop_report.staffing(db, x) for x in _stores(user, store_id))
    ]


@internal.get("/today")
def internal_today(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    """今天的订单汇总和进行中的单（和商户端接单管理看到的一样）；store_id 只看这一家门店，不填是能看的全部门店。"""
    user = opened(merchant_user(db, merchant_user_id), "orders")
    data = shop.board(db, [s.id for s in _stores(user, store_id)])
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


@internal.get("/reviews")
def internal_reviews(
    merchant_user_id: int,
    stars_max: int | None = None,
    unreplied: bool = False,
    store_id: int | None = None,
    db: Session = Depends(get_db),
):
    return _reviews(db, opened(merchant_user(db, merchant_user_id), "reviews"), store_id, stars_max, unreplied)


@internal.get("/goods")
def internal_goods(
    merchant_user_id: int, keyword: str = "", store_id: int | None = None, db: Session = Depends(get_db)
):
    user = merchant_user(db, merchant_user_id)
    return shop_agent.products(db, _stores(user, store_id), keyword)


@internal.get("/my-coupons")
def internal_my_coupons(merchant_user_id: int, db: Session = Depends(get_db)):
    """本商户发的券（D-225，和商户端「优惠券」一样；店员只看自己门店的和发给全部门店的）。"""
    user = opened(merchant_user(db, merchant_user_id), "coupons")
    rows = shop_coupon.of_merchant(db, user.merchant_id)
    if user.store_id:
        rows = [c for c in rows if c.store_id in (None, user.store_id)]
    return {"items": _coupons_out(db, rows)}


@internal.get("/booking-today")
def internal_booking_today(merchant_user_id: int, store_id: int | None = None, db: Session = Depends(get_db)):
    """今天的排号和预约（D-225）：每家门店开没开、排队的号、今天约的时段和谁到了。"""
    user = opened(merchant_user(db, merchant_user_id), "booking")
    today = cn_today()
    out = []
    for store in _stores(user, store_id):
        setting = shop_booking.setting_of(db, store)
        out.append(
            {
                "store_id": store.id,
                "store": store.name,
                "setting": booking_setting_out(setting),
                "queue": [queue_for_merchant(t) for t in shop_booking.queue_today(db, store)],
                "bookings": [booking_for_merchant(b) for b in shop_booking.bookings_on(db, store, today)],
            }
        )
    return {"day": today.isoformat(), "stores": out}


class DraftIn(BaseModel):
    merchant_user_id: int
    text: str = Field(max_length=1000)


@internal.post("/reviews/{source}/{review_id}/draft")
def internal_review_draft(source: str, review_id: int, body: DraftIn, db: Session = Depends(get_db)):
    user = opened(owner_only(merchant_user(db, body.merchant_user_id)), "reviews")
    r = _review(db, user, source, review_id)
    shop_review.set_draft(r, body.text)
    db.commit()
    return {"kind": shop_agent.REVIEW_KINDS[source], "id": r.id, "review": _review_out(db, r)}


class MarketingDraftIn(BaseModel):
    merchant_user_id: int
    channel: str
    promo: str = Field(max_length=BRIEF_MAX)
    products: list[str] = Field(default_factory=list)
    store_id: int | None = None


@internal.post("/marketing-draft")
async def internal_marketing_draft(body: MarketingDraftIn, db: Session = Depends(get_db)):
    """按营销文案智能体写一稿，存成营销内容的草稿（和「AI 营销」页生成的一样）。"""
    user = opened(owner_only(merchant_user(db, body.merchant_user_id)), "marketing")
    if body.channel not in CHANNELS:
        raise HTTPException(400, f"渠道只有：{'、'.join(CHANNELS)}")
    if not body.promo.strip():
        raise HTTPException(400, "要写清这次推什么")
    stores = _stores(user, body.store_id)
    pool = db.scalars(
        select(ShopProduct).where(ShopProduct.store_id.in_([s.id for s in stores]), ShopProduct.active)
    ).all()
    by_name = {p.name: p for p in pool}
    unknown = [n for n in body.products if n not in by_name]
    if unknown:
        raise HTTPException(404, f"本店没有在售的：{'、'.join(unknown)}")
    products = [by_name[n] for n in body.products]
    brief = marketing.Brief(body.channel, "亲切", body.promo.strip(), "", [p.id for p in products])
    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0)) as http:
        [made] = await marketing.create_drafts(db, http, user, stores, products, brief, body.store_id, n=1)
    db.commit()
    # 还缺什么（价格、时间、地址）一起交给 AI 店长，答复卡片上可以提示店长继续填（D-242）
    return {"kind": "marketing", **content_out(made.content, made.hint, images=[]), "needs": made.needs}


@internal.post("/marketing/{content_id}/revise")
def internal_marketing_revise(content_id: int, body: DraftIn, db: Session = Depends(get_db)):
    user = opened(owner_only(merchant_user(db, body.merchant_user_id)), "marketing")
    c = db.get(MarketingContent, content_id)
    if not c or c.merchant_id != user.merchant_id:
        raise HTTPException(404, "没有这条营销内容")
    marketing.edit(c, body.text)
    db.commit()
    return {"kind": "marketing", **content_out(c, images=marketing.image_links(db, c))}


class NoticeIn(BaseModel):
    merchant_user_id: int
    text: str = Field(max_length=1000)
    store_id: int | None = None
    notice_id: int | None = None


@internal.post("/notices/draft")
def internal_notice_draft(body: NoticeIn, db: Session = Depends(get_db)):
    user = owner_only(merchant_user(db, body.merchant_user_id))
    store = _stores(user, body.store_id)[0] if body.store_id is not None else None
    n = shop_agent.draft_notice(db, user, body.text, store, body.notice_id)
    db.commit()
    return {"kind": "notice", **shop_agent.notice_out(db, n)}


class AppFeedbackIn(BaseModel):
    tag: str
    text: str = Field(min_length=1, max_length=APP_FEEDBACK_MAX)


@router.post("/feedback", status_code=201)
def app_feedback(body: AppFeedbackIn, user: MerchantUser = Depends(anyone), db: Session = Depends(get_db)):
    """「设置 → 帮助与反馈」（D-225）：运营端反馈工单拉过去处理。"""
    if body.tag not in APP_FEEDBACK_TAGS:
        raise HTTPException(400, f"选一类：{'、'.join(APP_FEEDBACK_TAGS)}")
    if not body.text.strip():
        raise HTTPException(400, "写一下遇到了什么")
    db.add(MerchantFeedback(kind="app", merchant_user_id=user.id, reason=body.tag, text=body.text.strip()))
    db.commit()
    return {"ok": True}


@internal.get("/feedback")
def internal_feedback(after_id: int = 0, db: Session = Depends(get_db)):
    """运营端反馈工单拉商户的反馈（D-225）：回答不对的和帮助与反馈，编号比 after_id 大的，旧的在前，一次最多 200 条。"""
    rows = db.scalars(
        select(MerchantFeedback)
        .where(MerchantFeedback.id > after_id, MerchantFeedback.good.is_(False))
        .order_by(MerchantFeedback.id)
        .limit(200)
    ).all()
    return {
        "items": [
            {
                "id": f.id,
                "kind": f.kind,
                "kind_name": FEEDBACK_KINDS[f.kind],
                "merchant": f.user.merchant.name,
                "who": f"{f.user.name or f.user.phone[-4:]}（{ROLES[f.user.role]}）",
                "reason": f.reason,
                "text": f.text,
                "reply": f.reply,
                "trace_id": f.trace_id,
                "created_at": iso(f.created_at),
            }
            for f in rows
        ]
    }


@internal.get("/coupons")
def internal_coupons(db: Session = Depends(get_db)):
    """全部商户发的券（运营端「商户优惠券」用，D-219）：每种券带商户名、领用情况；新的在前。"""
    rows = list(db.scalars(select(ShopCoupon).order_by(ShopCoupon.id.desc())))
    names = dict(db.execute(select(Merchant.id, Merchant.name)).all())
    return {
        "items": [{**x, "merchant": names[c.merchant_id]} for c, x in zip(rows, _coupons_out(db, rows), strict=True)]
    }
