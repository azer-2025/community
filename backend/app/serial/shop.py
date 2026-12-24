"""周边好店订单（B，D-215）：商户端看到的、居民端看到的。商户只看到楼栋（送货上门再加单元门牌）和手机尾号，不给名字、完整手机号。"""

from ..models.community import CommunityComment, CommunityPost
from ..models.merchant import MerchantStore
from ..models.nearby import NearbyReview
from ..models.shop import ShopBooking, ShopBookingSetting, ShopCoupon, ShopOrder, ShopProduct, ShopQueue, ShopReview
from ..rules.community import TOPICS
from ..rules.shop import (
    BOOKING_STATUS,
    LOW_STARS,
    ORDER_MODES,
    ORDER_PAY_STATUS,
    ORDER_STATUS,
    QUEUE_STATUS,
    RESIDENT_CANCEL_FROM,
    REVIEW_SOURCES,
)
from ..timeutil import cn_date, iso

Review = ShopReview | NearbyReview


def rule_text(c: ShopCoupon) -> str:
    """「满 30 减 5」「无门槛减 3」"""
    cut = f"{c.cut_fen / 100:g}"
    return f"满 {c.threshold_fen / 100:g} 减 {cut}" if c.threshold_fen else f"无门槛减 {cut}"


def _items(o: ShopOrder) -> list[dict]:
    return [{"name": x.name, "qty": x.quantity, "price_fen": x.price_fen} for x in o.items]


def mask_resident_name(name: str) -> str:
    """居民名字只露姓和最后一个字：张三 → 张*，金小飞 → 金*飞。"""
    name = (name or "").strip()
    if not name:
        return "邻居"
    if len(name) == 1:
        return name + "*"
    if len(name) == 2:
        return name[0] + "*"
    return name[0] + "*" * (len(name) - 2) + name[-1]


def product_photos(p: ShopProduct, links: dict[int, str] | None = None) -> list[dict]:
    """社区优选详情页的轮播图：封面 + 商户另加的照片；没有就空着，前端自己放占位图。"""
    links = links or {}
    shots: list[tuple[int | None, int | None]] = [(p.photo_id, p.thumb_id)]
    for shot in p.gallery or []:
        if isinstance(shot, dict):
            shots.append((shot.get("photo_id"), shot.get("thumb_id")))
    out = []
    for photo_id, thumb_id in shots:
        if photo_id and photo_id in links:
            out.append(
                {
                    "photo": links[photo_id],
                    "thumb": links.get(thumb_id) if thumb_id else None,
                }
            )
    return out


def product_for_catalog(
    p: ShopProduct, store: MerchantStore, open_now: bool, links: dict[int, str] | None = None
) -> dict:
    """社区优选里的社区商家商品：和周边好店同一个商品，多带门店信息和详情页要用的封面。"""
    return {
        **product_for_resident(p, links),
        "photo": (links or {}).get(p.photo_id) if p.photo_id else None,
        "description": p.description,
        "store": {
            "id": store.id,
            "name": store.name,
            "address": store.address,
            "open_now": open_now,
        },
    }


def product_detail_for_resident(
    p: ShopProduct,
    store: MerchantStore,
    open_now: bool,
    links: dict[int, str],
    recent_orders: list[tuple[ShopOrder, int]],
    order_count: int,
    reviews: list[ShopReview],
    rating: dict,
) -> dict:
    """社区优选商品详情：商品、门店、实时订单（名字脱敏、只到楼栋）、邻居点评和详情描述。"""
    return {
        **product_for_catalog(p, store, open_now, links),
        "description": p.description,
        "photos": product_photos(p, links),
        "order_count": order_count,
        "recent_orders": [
            {
                "id": o.id,
                "who": mask_resident_name(o.resident.name),
                "place": o.resident.house.building.name,
                "qty": qty,
                "created_at": iso(o.created_at),
            }
            for o, qty in recent_orders
        ],
        "rating": rating,
        "reviews": [review_for_resident(r) for r in reviews],
    }


def _base(o: ShopOrder) -> dict:
    return {
        "id": o.id,
        "no": f"{o.day_no} 号",
        "status": o.status,
        "status_name": ORDER_STATUS.get(o.status, o.status),
        "mode": o.mode,
        "mode_name": ORDER_MODES.get(o.mode, o.mode),
        "items": _items(o),
        "total_fen": o.total_fen,
        "discount_fen": o.discount_fen,
        "pay_fen": o.pay_fen,
        "pay_status": o.pay_status,
        "pay_status_name": ORDER_PAY_STATUS.get(o.pay_status, o.pay_status),
        "pay_no": o.pay_no,
        "refunded_fen": o.refunded_fen,
        "paid_at": iso(o.paid_at),
        "coupon": rule_text(o.claim.coupon) if o.claim else "",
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
        # 线上付的还没付完：居民点「去付款」用这张支付单（D-235）
        "need_pay": o.pay_status == "unpaid",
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


def product_for_resident(p: ShopProduct, links: dict[int, str] | None = None) -> dict:
    """links：商品照片的临时链接（店长拍过的才有，D-225）。"""
    thumb = (links or {}).get(p.thumb_id) if p.thumb_id else None
    return {"id": p.id, "name": p.name, "category": p.category, "price_fen": p.price_fen, "thumb": thumb}


def _review_photos(r: Review, links: dict[int, str]) -> list[dict]:
    if isinstance(r, ShopReview):
        return []
    return [{"url": links[a], "thumb": links[b]} for a, b in zip(r.photo_ids, r.thumb_ids, strict=True) if a in links]


def review_photo_ids(rows: list[Review]) -> list[int]:
    """到店买单评价的配图（大图、缩略图），一次取临时链接。"""
    return [i for r in rows if isinstance(r, NearbyReview) for i in [*r.photo_ids, *r.thumb_ids]]


def review_for_merchant(r: Review, links: dict[int, str] | None = None) -> dict:
    """商户端、AI 店长看的一条评价：不给居民的名字和手机号，只给楼栋。两处来的评价（D-224）同一个样子，source 分开；
    编号只在同一来源里唯一，回复、拟回复都要带 source。"""
    source = "shop" if isinstance(r, ShopReview) else "nearby"
    if isinstance(r, ShopReview):
        store, stars, text = r.store, r.stars, r.text
        items, order_no, order_day = [x.name for x in r.order.items], f"{r.order.day_no} 号", r.order.day
        resident = r.order.resident
    else:
        store, stars, text = r.shop.store, r.rating, r.body
        items, order_no, order_day = [], f"买单 {r.order.amount_fen / 100:g} 元", cn_date(r.order.paid_at)
        resident = r.author
    return {
        "id": r.id,
        "source": source,
        "source_name": REVIEW_SOURCES.get(source, source),
        "store_id": store.id,
        "store": store.name,
        "stars": stars,
        "low": stars <= LOW_STARS,
        "text": text,
        "items": items,
        "photos": _review_photos(r, links or {}),
        "order_no": order_no,
        "order_day": order_day.isoformat(),
        "who": f"{resident.house.building.name}的居民",
        "created_at": iso(r.created_at),
        "reply": r.reply,
        "reply_at": iso(r.reply_at),
        "draft": r.draft,
        "draft_at": iso(r.draft_at),
    }


def review_for_resident(r: Review, links: dict[int, str] | None = None) -> dict:
    """居民端看的一条评价：店铺页给别人看，不带是谁写的。到店买单的（D-224）没有「买了什么」，带配图。"""
    source = "shop" if isinstance(r, ShopReview) else "nearby"
    return {
        "id": r.id,
        "source": source,
        "source_name": REVIEW_SOURCES.get(source, source),
        "stars": r.stars if isinstance(r, ShopReview) else r.rating,
        "text": r.text if isinstance(r, ShopReview) else r.body,
        "items": [x.name for x in r.order.items] if isinstance(r, ShopReview) else [],
        "photos": _review_photos(r, links or {}),
        "created_at": iso(r.created_at),
        "reply": r.reply,
        "reply_at": iso(r.reply_at),
    }


def _coupon_base(c: ShopCoupon) -> dict:
    return {
        "id": c.id,
        "rule": rule_text(c),
        "threshold_fen": c.threshold_fen,
        "cut_fen": c.cut_fen,
        "store_id": c.store_id,
        "store": c.store.name if c.store else "全部门店",
        "start_on": c.start_on.isoformat(),
        "end_on": c.end_on.isoformat(),
    }


def coupon_for_merchant(c: ShopCoupon, state: str, state_name: str, stats: dict) -> dict:
    """商户端看的一种券：发了几张、领了几张、用了几张，这些单实付多少、券减了多少。"""
    return {
        **_coupon_base(c),
        "total": c.total,
        "status": c.status,
        "state": state,
        "state_name": state_name,
        "created_at": iso(c.created_at),
        "stopped_at": iso(c.stopped_at),
        **stats,
    }


def coupon_for_resident(c: ShopCoupon, left: int, mine: str) -> dict:
    """居民在店铺页看的一种券。left：还剩几张；mine：none 没领 / usable 领了能用 / used 领了已用掉。"""
    return {**_coupon_base(c), "left": left, "mine": mine}


# ---------- 社区（D-220）：商户端看跟本店有关的帖子、评论 ----------

# 帖子为什么被隐藏（community_post.hidden）
HIDDEN = {"report": "居民举报多，已隐藏", "image": "照片没过复核，已隐藏", "staff": "物业隐藏了"}


def community_post_for_merchant(p: CommunityPost, author: dict, cover: dict | None, waiting: bool) -> dict:
    """商户端列表里的一条帖子。author 是 serial.community.post_author 拼好的；waiting：居民的评论还没回。"""
    return {
        "id": p.id,
        "title": p.title,
        "excerpt": p.body[:60],
        "topic": p.topic,
        "topic_name": TOPICS.get(p.topic, ""),
        "author": author,
        "by_store": p.merchant_user_id is not None,
        "store": {"id": p.store.id, "name": p.store.name},
        "cover": cover,
        "images": len(p.images),
        "likes": p.like_count,
        "favs": p.fav_count,
        "comments": p.comment_count,
        "hidden": p.hidden,
        "hidden_name": HIDDEN.get(p.hidden, ""),
        "waiting": waiting,
        "created_at": iso(p.created_at),
    }


def community_comment_for_merchant(c: CommunityComment, author: dict, reply_to_name: str | None) -> dict:
    """商户端看的一条评论。商家只能删本店的回复。"""
    by_store = c.merchant_user_id is not None
    return {
        "id": c.id,
        "author": author,
        "by_store": by_store,
        "body": c.body,
        "reply_to": c.reply_to,
        "reply_to_name": reply_to_name,
        "can_delete": by_store,
        "created_at": iso(c.created_at),
    }


# ---------- 预约排号（D-222） ----------


def booking_setting_out(s: ShopBookingSetting) -> dict:
    return {
        "queue_on": s.queue_on,
        "booking_on": s.booking_on,
        "slot_minutes": s.slot_minutes,
        "slot_capacity": s.slot_capacity,
    }


def _tail(r) -> str:
    """商户看到的居民：楼栋 + 手机尾号，不给名字（和接单一样）。"""
    return f"{r.house.building.name} · 尾号 {r.phone[-4:]}"


def queue_for_merchant(t: ShopQueue) -> dict:
    return {
        "id": t.id,
        "no": t.no,
        "status": t.status,
        "status_name": QUEUE_STATUS.get(t.status, t.status),
        "who": _tail(t.resident),
        "created_at": iso(t.created_at),
        "called_at": iso(t.called_at),
    }


def queue_for_resident(t: ShopQueue, ahead: int) -> dict:
    return {
        "id": t.id,
        "no": t.no,
        "status": t.status,
        "status_name": QUEUE_STATUS.get(t.status, t.status),
        "ahead": ahead,
    }


def ticket_for_resident(t: ShopQueue, ahead: int) -> dict:
    """「我的预约排号」里的一个号：哪家店、哪天。"""
    return {**queue_for_resident(t, ahead), "day": t.day.isoformat(), "store": {"id": t.store.id, "name": t.store.name}}


def _booking_base(b: ShopBooking) -> dict:
    return {
        "id": b.id,
        "day": b.day.isoformat(),
        "slot": b.slot,
        "note": b.note,
        "status": b.status,
        "status_name": BOOKING_STATUS.get(b.status, b.status),
        "cancelled_by": b.cancelled_by,
        "cancel_reason": b.cancel_reason,
        "created_at": iso(b.created_at),
    }


def booking_for_merchant(b: ShopBooking) -> dict:
    return {**_booking_base(b), "who": _tail(b.resident)}


def booking_for_resident(b: ShopBooking) -> dict:
    return {**_booking_base(b), "store": {"id": b.store.id, "name": b.store.name}}
