"""周边好店订单（B，D-215）：商户端看到的、居民端看到的。商户只看到楼栋（送货上门再加单元门牌）和手机尾号，不给名字、完整手机号。"""

from ..models.merchant import MerchantStore
from ..models.shop import ShopOrder, ShopProduct, ShopReview
from ..rules.shop import LOW_STARS, ORDER_MODES, ORDER_STATUS, RESIDENT_CANCEL_FROM
from ..timeutil import iso


def _items(o: ShopOrder) -> list[dict]:
    return [{"name": x.name, "qty": x.quantity, "price_fen": x.price_fen} for x in o.items]


def _base(o: ShopOrder) -> dict:
    return {
        "id": o.id,
        "no": f"{o.day_no} 号",
        "status": o.status,
        "status_name": ORDER_STATUS[o.status],
        "mode": o.mode,
        "mode_name": ORDER_MODES[o.mode],
        "items": _items(o),
        "total_fen": o.total_fen,
        "note": o.note,
        "cancel_reason": o.cancel_reason,
        "cancelled_by": o.cancelled_by,
        "created_at": iso(o.created_at),
        "accepted_at": iso(o.accepted_at),
        "ready_at": iso(o.ready_at),
        "done_at": iso(o.done_at),
        "cancelled_at": iso(o.cancelled_at),
    }


def order_for_merchant(o: ShopOrder) -> dict:
    house, tail = o.resident.house, o.resident.phone[-4:]
    where = house.label if o.mode == "delivery" else house.building.name
    return {**_base(o), "store": o.store.name, "who": f"{where} · 尾号 {tail}"}


def order_for_resident(o: ShopOrder) -> dict:
    s = o.store
    return {
        **_base(o),
        "store": {"id": s.id, "name": s.name, "address": s.address, "phone": s.phone},
        "can_cancel": o.status in RESIDENT_CANCEL_FROM,
    }


def store_for_resident(s: MerchantStore, open_now: bool, products: int) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "category": s.merchant.category,
        "address": s.address,
        "phone": s.phone,
        "hours": s.hours,
        "open_now": open_now,
        "paused": not s.is_open,
        "products": products,
    }


def product_for_resident(p: ShopProduct) -> dict:
    return {"id": p.id, "name": p.name, "category": p.category, "price_fen": p.price_fen}


def review_for_merchant(r: ShopReview) -> dict:
    """商户端、AI 店长看的一条评价：不给居民的名字和手机号，只给楼栋。"""
    return {
        "id": r.id,
        "store_id": r.store_id,
        "store": r.store.name,
        "stars": r.stars,
        "low": r.stars <= LOW_STARS,
        "text": r.text,
        "items": [x.name for x in r.order.items],
        "order_no": f"{r.order.day_no} 号",
        "order_day": r.order.day.isoformat(),
        "who": f"{r.order.resident.house.building.name}的居民",
        "created_at": iso(r.created_at),
        "reply": r.reply,
        "reply_at": iso(r.reply_at),
        "draft": r.draft,
        "draft_at": iso(r.draft_at),
    }


def review_for_resident(r: ShopReview) -> dict:
    """居民端看的一条评价：店铺页给别人看，不带是谁写的。"""
    return {
        "id": r.id,
        "stars": r.stars,
        "text": r.text,
        "items": [x.name for x in r.order.items],
        "created_at": iso(r.created_at),
        "reply": r.reply,
        "reply_at": iso(r.reply_at),
    }
