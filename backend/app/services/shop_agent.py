"""AI 店长连着办事（D-217，docs/rules/shop.md「AI 店长」）：一段对话存中台、商品信息、店内通知，
以及把这句话里写过的草稿整理成商户端的确认卡片。草稿发出去（回复评价、发通知、确认营销内容）走商户端普通接口。"""

import json
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agent.runtime import ToolCall
from ..models.marketing import MarketingContent
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop import ShopChat, ShopNotice, ShopProduct, ShopStock
from ..rules.shop import CHAT_KEEP_TURNS, NOTICE_MAX, RESTOCK_SALES_DAYS
from ..serial.marketing import content_out
from ..serial.shop import review_for_merchant, review_photo_ids
from ..timeutil import cn_today, iso, utcnow
from . import marketing, nearby, notify, photos, shop_report, shop_review

# 评价回复草稿的 kind：两处来的评价编号各自从 1 起（D-224），kind 分开，确认卡片才不会认错
REVIEW_KINDS = {"shop": "review_reply", "nearby": "nearby_review_reply"}

# 写草稿的工具（docs/mcp-tools/shop.md）：返回里有 kind、id
DRAFT_TOOLS = ("draft_review_reply", "draft_marketing", "revise_marketing", "draft_staff_notice")

# 商户端答复下面「查了什么」那一行用的中文名
TOOL_NAMES = {
    "my_stores": "门店",
    "sales_summary": "经营报告",
    "today_orders": "今天的订单",
    "product_ranking": "爆品滞销",
    "restock_advice": "补货建议",
    "staffing_advice": "排班建议",
    "list_reviews": "评价",
    "product_info": "商品",
    "list_coupons": "优惠券",
    "booking_today": "预约排号",
    "draft_review_reply": "写评价回复",
    "draft_marketing": "写营销文案",
    "revise_marketing": "改营销文案",
    "draft_staff_notice": "写店内通知",
}


# ---------- 一段对话 ----------


def chat_of(db: Session, user: MerchantUser, chat_id: int | None) -> ShopChat:
    """接着说的对话只能是自己的；不带 chat_id 是新对话（还没存，答完再存）。"""
    if chat_id is None:
        return ShopChat(merchant_user_id=user.id, messages=[])
    chat = db.get(ShopChat, chat_id)
    if not chat or chat.merchant_user_id != user.id:
        raise HTTPException(404, "没有这段对话，请点「新对话」重新开始")
    return chat


def trim(messages: list[dict]) -> list[dict]:
    """只留最近 CHAT_KEEP_TURNS 句商户的话：从那句话开始截，工具调用和它的结果不会被拆开。"""
    starts = [i for i, m in enumerate(messages) if m.get("role") == "user"]
    return messages[starts[-CHAT_KEEP_TURNS] :] if len(starts) > CHAT_KEEP_TURNS else messages


def save(db: Session, chat: ShopChat, messages: list[dict]) -> None:
    chat.messages = trim(messages)
    chat.updated_at = utcnow()
    db.add(chat)
    db.flush()


# ---------- 这句话写过的草稿 → 确认卡片 ----------


def written(calls: list[ToolCall]) -> list[tuple[str, int]]:
    """这句话里写成功的草稿 (kind, id)，按最后一次写的顺序，同一份只留一次。"""
    out: dict[tuple[str, int], None] = {}
    for c in calls:
        if c.name not in DRAFT_TOOLS:
            continue
        try:
            result = json.loads(c.result)
        except json.JSONDecodeError:
            continue  # 工具出错时是一句话（runtime.result_text），没有写成草稿
        if result.get("ok"):
            key = (result["data"]["kind"], result["data"]["id"])
            out.pop(key, None)
            out[key] = None
    return list(out)


def card(db: Session, user: MerchantUser, kind: str, item_id: int) -> dict | None:
    """一份草稿现在的样子（商户可能已经确认过了）；不是这个商户的不给。"""
    if kind in REVIEW_KINDS.values():
        source = next(k for k, v in REVIEW_KINDS.items() if v == kind)
        r = shop_review.get(db, source, item_id)
        store_id = shop_review.store_id_of(r) if r else None
        if store_id and db.get(MerchantStore, store_id).merchant_id == user.merchant_id:
            links = photos.link_map(db, nearby.SERVICE, review_photo_ids([r]))
            return {"kind": kind, "id": r.id, "review": review_for_merchant(r, links)}
    elif kind == "marketing":
        c = db.get(MarketingContent, item_id)
        if c and c.merchant_id == user.merchant_id:
            return {"kind": kind, "id": c.id, "content": content_out(c, images=marketing.image_links(db, c))}
    elif kind == "notice":
        n = db.get(ShopNotice, item_id)
        if n and n.merchant_id == user.merchant_id:
            return {"kind": kind, "id": n.id, "notice": notice_out(db, n)}
    return None


def cards(db: Session, user: MerchantUser, calls: list[ToolCall]) -> list[dict]:
    return [c for kind, item_id in written(calls) if (c := card(db, user, kind, item_id))]


# ---------- 商品信息 ----------


def products(db: Session, stores: list[MerchantStore], keyword: str = "", limit: int = 50) -> list[dict]:
    """商品：价格、在不在售、最近一次库存、最近 7 天（到昨天）卖了多少。"""
    store_ids = [s.id for s in stores]
    names = {s.id: s.name for s in stores}
    q = select(ShopProduct).where(ShopProduct.store_id.in_(store_ids))
    if keyword.strip():
        q = q.where(ShopProduct.name.contains(keyword.strip()))
    rows = list(db.scalars(q.order_by(ShopProduct.store_id, ShopProduct.id).limit(limit)))
    stock: dict[int, ShopStock] = {}
    for s in db.scalars(
        select(ShopStock).where(ShopStock.product_id.in_([p.id for p in rows])).order_by(ShopStock.on_date)
    ):
        stock[s.product_id] = s
    today = cn_today()
    sold = shop_report.facts(db, store_ids, today - timedelta(days=RESTOCK_SALES_DAYS), today - timedelta(days=1))
    return [
        {
            "id": p.id,
            "store_id": p.store_id,
            "store": names[p.store_id],
            "name": p.name,
            "category": p.category,
            "price_fen": p.price_fen,
            "on_sale": p.active,
            "stock": stock[p.id].quantity if p.id in stock else None,
            "stock_on": stock[p.id].on_date.isoformat() if p.id in stock else None,
            "sold_7d": sold.by_product.get(p.id, 0),
        }
        for p in rows
    ]


# ---------- 店内通知 ----------


def clerks(db: Session, notice: ShopNotice) -> list[MerchantUser]:
    """会收到这条通知的店员：这家门店的（没选门店是全部门店的），在职的。"""
    q = select(MerchantUser).where(
        MerchantUser.merchant_id == notice.merchant_id, MerchantUser.role == "clerk", MerchantUser.active
    )
    if notice.store_id is not None:
        q = q.where(MerchantUser.store_id == notice.store_id)
    return list(db.scalars(q.order_by(MerchantUser.id)))


def notice_out(db: Session, n: ShopNotice) -> dict:
    return {
        "id": n.id,
        "store_id": n.store_id,
        "store": n.store.name if n.store else "全部门店",
        "text": n.text,
        "status": n.status,
        "to": [u.name or f"尾号 {u.phone[-4:]}" for u in clerks(db, n)],
        "created_at": iso(n.created_at),
        "sent_at": iso(n.sent_at),
    }


def draft_notice(
    db: Session, user: MerchantUser, text: str, store: MerchantStore | None, notice_id: int | None
) -> ShopNotice:
    """写一条店内通知草稿；带 notice_id 是改那一条（只有草稿能改）。不 commit。"""
    text = text.strip()
    if not text:
        raise HTTPException(400, "通知不能是空的")
    if len(text) > NOTICE_MAX:
        raise HTTPException(400, f"通知最多 {NOTICE_MAX} 个字")
    if notice_id is None:
        n = ShopNotice(merchant_id=user.merchant_id, created_by=user.id, text=text)
        db.add(n)
    else:
        n = db.get(ShopNotice, notice_id)
        if not n or n.merchant_id != user.merchant_id:
            raise HTTPException(404, "没有这条通知")
        if n.status != "draft":
            raise HTTPException(409, "这条通知已经发出去了，改不了，可以再写一条")
        n.text = text
    n.store_id = store.id if store else None
    db.flush()
    return n


def send_notice(db: Session, n: ShopNotice) -> None:
    """店长点发送：店员在商户端抽屉里看到，同时发短信（短信服务商签约前只记录不发）。不 commit。"""
    if n.status != "draft":
        raise HTTPException(409, "这条通知已经发过了")
    n.status = "sent"
    n.sent_at = utcnow()
    for u in clerks(db, n):
        notify.send(db, biz="shop", title="店里的通知", body=n.text, phone=u.phone, channels=("sms",))


def notices_for(db: Session, user: MerchantUser, limit: int = 30) -> list[ShopNotice]:
    """店长看全部（含草稿）；店员看发给自己门店和全部门店的、已发出的。"""
    q = select(ShopNotice).where(ShopNotice.merchant_id == user.merchant_id)
    if user.role != "owner":
        q = q.where(
            ShopNotice.status == "sent",
            (ShopNotice.store_id.is_(None)) | (ShopNotice.store_id == user.store_id),
        )
    return list(db.scalars(q.order_by(ShopNotice.id.desc()).limit(limit)))
