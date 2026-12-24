"""周边好店 · 居民端（B，D-215，docs/rules/shop.md「下单」）：附近的店、店里的商品、下单、我的订单、取消。居民令牌。

一期不在线付款，到店自提时付、送到时付；线上付款等 A 的支付（A2-45～A2-47）合并后接。
商户发布的营销内容（D-216，docs/rules/marketing.md）：店铺动态、推给我的、「接收周边商户消息」开关、浏览点击统计。
优惠券（D-219）：店铺页领券，下单自动用省钱最多的一张，「我的券」看领过的。
预约排号（D-222）：门店开了排号，店铺页取号、看前面几位、不排了；开了预约，选哪天哪个时段约、取消。
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import distinct, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import current_resident
from ..models.houses import House, Resident
from ..models.marketing import MarketingContent, MarketingPush
from ..models.merchant import Merchant, MerchantStore
from ..models.shop import ShopBooking, ShopCoupon, ShopOrder, ShopOrderItem, ShopProduct, ShopQueue, ShopReview
from ..rules.marketing import EVENTS, SHOW_FROM
from ..rules.merchant import STATUS as MERCHANT_STATUS
from ..rules.shop import (
    STOREFRONT_RECENT_DAYS,
    STOREFRONT_RECENT_ORDERS,
    STOREFRONT_REVIEW_DAYS,
    STOREFRONT_REVIEWS,
)
from ..serial.marketing import post_for_resident
from ..serial.shop import (
    booking_for_resident,
    coupon_for_resident,
    order_for_resident,
    product_detail_for_resident,
    product_for_catalog,
    product_for_resident,
    queue_for_resident,
    review_for_resident,
    review_photo_ids,
    rule_text,
    store_for_resident,
    ticket_for_resident,
)
from ..services import (
    marketing,
    nearby,
    payments,
    photos,
    shop,
    shop_booking,
    shop_coupon,
    shop_live,
    shop_media,
    shop_money,
    shop_review,
)
from ..timeutil import cn_today, iso, utcnow

router = APIRouter(prefix="/api/resident/shops", tags=["周边好店"])
MINE_LIMIT = 30
REVIEWS_SHOWN_DAYS = 365  # 店铺页给居民看最近一年的评价（最多 10 条）
POSTS_LIMIT = 30


def _store(db: Session, store_id: int) -> MerchantStore:
    store = db.get(MerchantStore, store_id)
    if not shop.usable_store(store):
        raise HTTPException(404, "没有这家店")
    return store


@router.get("")
def stores(_: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """已通过审核的商户的门店；能下单的排前面。"""
    counts = dict(
        db.execute(
            select(ShopProduct.store_id, func.count())
            .where(ShopProduct.active, ShopProduct.price_fen.is_not(None))
            .group_by(ShopProduct.store_id)
        ).all()
    )
    rows = [s for s in db.scalars(select(MerchantStore).order_by(MerchantStore.id)) if shop.usable_store(s)]
    out = [store_for_resident(s, shop.open_now(s), counts.get(s.id, 0)) for s in rows]
    return sorted(out, key=lambda x: (not x["open_now"], x["products"] == 0))


@router.get("/orders")
def my_orders(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我下过的单，新的在前，最多 30 条。"""
    rows = db.scalars(
        select(ShopOrder).where(ShopOrder.resident_id == me.id).order_by(ShopOrder.created_at.desc()).limit(MINE_LIMIT)
    )
    return [_order(db, o) for o in rows]


def _order(db: Session, o: ShopOrder) -> dict:
    """居民看的订单，带评价：评过的给评价和商户回复，没评过的给能不能评。"""
    # 线上付的还没付、又过了期限的，先把支付单关掉（订单跟着取消，D-235）
    shop_money.ensure_payable(db, o)
    r = shop_review.of_order(db, o)
    return {
        **order_for_resident(o),
        "review": review_for_resident(r) if r else None,
        "can_review": shop_review.can_review(o, r),
    }


def _mine(db: Session, me: Resident, order_id: int) -> ShopOrder:
    order = db.get(ShopOrder, order_id)
    if not order or order.resident_id != me.id:
        raise HTTPException(404, "没有这个订单")
    return order


@router.get("/orders/{order_id}")
def my_order(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _order(db, _mine(db, me, order_id))


class ReviewIn(BaseModel):
    stars: int
    text: str = ""


@router.post("/orders/{order_id}/review", status_code=201)
def review(order_id: int, body: ReviewIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """给已完成的单打分评价（D-217）：完成后 7 天内、一单一次。"""
    order = _mine(db, me, order_id)
    shop_review.add(db, me, order, body.stars, body.text)
    db.commit()
    shop_live.publish("review", order.store_id)
    return _order(db, order)


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = _mine(db, me, order_id)
    shop.resident_cancel(order)
    shop.cancel_side_effects(db, order, "resident")  # 线上付过的原路退（D-235）
    db.commit()
    shop_live.publish("order", order.store_id)
    return _order(db, order)


# ---------- 商户发布的内容（B5-52）、推送（B4-54）、浏览点击（B5-53） ----------


def _published(store_id: int | None = None):
    """已发布、商户能正常使用的内容。store_id：这家门店的，加上同一商户发给全部门店的。"""
    usable = [k for k, v in MERCHANT_STATUS.items() if v[2]]
    q = (
        select(MarketingContent)
        .join(Merchant, Merchant.id == MarketingContent.merchant_id)
        .where(MarketingContent.status.in_(SHOW_FROM), Merchant.status.in_(usable))
    )
    if store_id is not None:
        store = select(MerchantStore.merchant_id).where(MerchantStore.id == store_id).scalar_subquery()
        q = q.where(
            or_(
                MarketingContent.store_id == store_id,
                (MarketingContent.store_id.is_(None)) & (MarketingContent.merchant_id == store),
            )
        )
    return q.order_by(MarketingContent.published_at.desc(), MarketingContent.id.desc())


def _post(db: Session, c: MarketingContent) -> dict:
    name = db.get(MerchantStore, c.store_id).name if c.store_id else db.get(Merchant, c.merchant_id).name
    store_id = c.store_id or db.scalar(
        select(MerchantStore.id).where(MerchantStore.merchant_id == c.merchant_id).order_by(MerchantStore.id)
    )
    return {**post_for_resident(c, name, marketing.image_links(db, c)), "store_id": store_id}


@router.get("/posts")
def posts(store_id: int | None = None, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """商户发布的内容，新的在前，最多 30 条；带 store_id 只看这家店的。"""
    if store_id is not None:
        _store(db, store_id)
    return [_post(db, c) for c in db.scalars(_published(store_id).limit(POSTS_LIMIT))]


def _visible(db: Session, content_id: int) -> MarketingContent:
    c = db.get(MarketingContent, content_id)
    if not marketing.visible(db, c):
        raise HTTPException(404, "这条内容已经下架了")
    return c


@router.get("/posts/{content_id}")
def post(content_id: int, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return _post(db, _visible(db, content_id))


class SeenIn(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=POSTS_LIMIT)


@router.post("/posts/seen")
def seen(body: SeenIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """页面上露出来的内容各记一次浏览（同一天同一条只记一次）；下架了的跳过。"""
    counted = 0
    # 并发批次按相同顺序写入，避免 PostgreSQL 互相等待对方已写入的内容。
    for cid in sorted(set(body.ids)):
        c = db.get(MarketingContent, cid)
        if marketing.visible(db, c):
            counted += marketing.record(db, c, me, "view")
    db.commit()
    return {"counted": counted}


@router.post("/posts/{content_id}/{kind}")
def event(content_id: int, kind: str, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """记一次浏览或点击（view / click）。点开推给我的内容时也把推送标成已打开。"""
    if kind not in EVENTS:
        raise HTTPException(404, "只记浏览和点击")
    counted = marketing.record(db, _visible(db, content_id), me, kind)
    db.commit()
    return {"counted": counted}


@router.get("/inbox")
def inbox(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """推给我的商户消息，新的在前，最多 30 条；下架了的不再显示。"""
    rows = db.execute(
        select(MarketingPush, MarketingContent)
        .join(MarketingContent, MarketingContent.id == MarketingPush.content_id)
        .where(MarketingPush.resident_id == me.id)
        .order_by(MarketingPush.created_at.desc())
        .limit(MINE_LIMIT)
    ).all()
    return [
        {**_post(db, c), "pushed_at": iso(p.created_at), "opened": p.opened_at is not None}
        for p, c in rows
        if marketing.visible(db, c)
    ]


class OptinIn(BaseModel):
    on: bool


@router.get("/subscribe")
def subscription(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """「接收周边商户消息」开关，默认关（B4-54）。"""
    return {"on": marketing.optin_of(db, me)}


@router.put("/subscribe")
def subscribe(body: OptinIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    marketing.set_optin(db, me, body.on)
    db.commit()
    return {"on": body.on}


# ---------- 优惠券（D-219） ----------


def _coupons_at(db: Session, me: Resident, store: MerchantStore) -> list[dict]:
    """店铺页上的券：还剩几张、我领没领、领了还能不能用。"""
    shown = shop_coupon.shown_at(db, store)
    stats = shop_coupon.stats(db, shown)
    mine = {x.coupon_id: x for x in shop_coupon.claims_of(db, me, [c.id for c in shown])}
    used = shop_coupon.used_claim_ids(db, [x.id for x in mine.values()])
    out = []
    for c in shown:
        got = mine.get(c.id)
        state = "none" if not got else ("used" if got.id in used else "usable")
        out.append(coupon_for_resident(c, max(0, c.total - stats[c.id]["claimed"]), state))
    return out


def _coupon_store(c: ShopCoupon) -> MerchantStore | None:
    """券用在哪家店：指定了门店就是那家，发给全部门店的取这个商户第一家能下单的店；商户不能用了返回 None。"""
    stores = [c.store] if c.store else c.merchant.stores
    return next((s for s in stores if shop.usable_store(s)), None)


@router.post("/coupons/{coupon_id}/claim", status_code=201)
def claim_coupon(coupon_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """领一张券（一种券每人一张）；返回领完以后这种券的样子。"""
    c = db.get(ShopCoupon, coupon_id)
    if not c:
        raise HTTPException(404, "没有这张券")
    store = _coupon_store(c)
    if not store:
        raise HTTPException(404, "没有这张券")
    shop_coupon.claim(db, me, c)
    db.commit()
    return next(x for x in _coupons_at(db, me, store) if x["id"] == c.id)


@router.get("/coupons")
def my_coupons(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我领过的券，新领的在前：能用的、用掉了的、过期了的。"""
    claims = shop_coupon.claims_of(db, me)
    used = shop_coupon.used_claim_ids(db, [x.id for x in claims])
    today = cn_today()
    out = []
    for x in claims:
        c = x.coupon
        state = "used" if x.id in used else ("expired" if c.end_on < today else "usable")
        store = _coupon_store(c)
        out.append(
            {
                "id": x.id,
                "coupon_id": c.id,
                "rule": rule_text(c),
                "store_id": store.id if store else None,
                "store": c.store.name if c.store else f"{c.merchant.name}（全部门店）",
                "start_on": c.start_on.isoformat(),
                "end_on": c.end_on.isoformat(),
                "state": state,
            }
        )
    return out


@router.get("/bookings")
def my_bookings(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的预约排号（D-229）：今天取的号（各家店）、今天起的预约（含店里取消的，看得到原因）、以前的预约。"""
    return {
        "tickets": [ticket_for_resident(t, shop_booking.ahead(db, t)) for t in shop_booking.my_tickets_today(db, me)],
        "upcoming": [booking_for_resident(b) for b in shop_booking.upcoming(db, me)],
        "past": [booking_for_resident(b) for b in shop_booking.past_bookings(db, me)],
    }


def _product_shot_ids(p: ShopProduct) -> list[int]:
    ids = [i for i in (p.photo_id, p.thumb_id) if i]
    for item in p.gallery or []:
        if isinstance(item, dict):
            ids.extend(i for i in (item.get("photo_id"), item.get("thumb_id")) if i)
    return ids


@router.get("/products")
def catalog(
    limit: int = Query(24, ge=1, le=100), _: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """社区优选里的「社区商家」商品：周边好店在售商品，新的在前；只带门店信息，不泄露居民信息。"""
    rows = db.execute(
        select(ShopProduct, MerchantStore)
        .join(MerchantStore, ShopProduct.store_id == MerchantStore.id)
        .where(ShopProduct.active, ShopProduct.price_fen.is_not(None))
        .order_by(ShopProduct.id.desc())
    ).all()
    picked = [(p, s) for p, s in rows if shop.usable_store(s)][:limit]
    shots = photos.link_map(db, shop_media.SERVICE, [i for p, _ in picked for i in _product_shot_ids(p)])
    return [product_for_catalog(p, s, shop.open_now(s), shots) for p, s in picked]


@router.get("/products/{product_id}")
def product_detail(product_id: int, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """社区优选商品详情：对应门店、最近订单（脱敏）、邻居点评和详情描述。"""
    p = db.get(ShopProduct, product_id)
    if not p or not p.active or p.price_fen is None:
        raise HTTPException(404, "没有这个商品")
    s = db.get(MerchantStore, p.store_id)
    if not shop.usable_store(s):
        raise HTTPException(404, "没有这个商品")

    since = utcnow() - timedelta(days=STOREFRONT_RECENT_DAYS)
    order_filters = (
        ShopOrderItem.product_id == p.id,
        ShopOrder.store_id == p.store_id,
        ShopOrder.status != "cancelled",
        ShopOrder.created_at >= since,
    )
    recent = db.execute(
        select(ShopOrder, ShopOrderItem.quantity)
        .join(ShopOrderItem, ShopOrderItem.order_id == ShopOrder.id)
        .where(*order_filters)
        .options(selectinload(ShopOrder.resident).selectinload(Resident.house).selectinload(House.building))
        .order_by(ShopOrder.created_at.desc())
        .limit(STOREFRONT_RECENT_ORDERS)
    ).all()
    order_count = db.scalar(
        select(func.count(distinct(ShopOrder.resident_id)))
        .select_from(ShopOrder)
        .join(ShopOrderItem, ShopOrderItem.order_id == ShopOrder.id)
        .where(*order_filters)
    )
    review_since = utcnow() - timedelta(days=STOREFRONT_REVIEW_DAYS)
    review_where = (
        ShopOrderItem.product_id == p.id,
        ShopOrder.store_id == p.store_id,
        ShopReview.created_at >= review_since,
    )
    reviews = list(
        db.scalars(
            select(ShopReview)
            .join(ShopOrder, ShopOrder.id == ShopReview.order_id)
            .join(ShopOrderItem, ShopOrderItem.order_id == ShopOrder.id)
            .where(*review_where)
            .options(selectinload(ShopReview.order).selectinload(ShopOrder.items))
            .order_by(ShopReview.created_at.desc())
            .limit(STOREFRONT_REVIEWS)
        )
    )
    review_count, stars = db.execute(
        select(func.count(ShopReview.id), func.coalesce(func.sum(ShopReview.stars), 0))
        .join(ShopOrder, ShopOrder.id == ShopReview.order_id)
        .join(ShopOrderItem, ShopOrderItem.order_id == ShopOrder.id)
        .where(*review_where)
    ).one()
    links = photos.link_map(db, shop_media.SERVICE, _product_shot_ids(p))
    rating = {
        "count": int(review_count),
        "avg": round(stars / review_count, 1) if review_count else None,
    }
    return product_detail_for_resident(
        p,
        s,
        shop.open_now(s),
        links,
        [(o, qty) for o, qty in recent],
        int(order_count or 0),
        reviews,
        rating,
    )


@router.get("/events")
async def events(request: Request, _: Resident = Depends(current_resident)):
    """周边好店 / 社区商家的实时事件流（SSE，docs/rules/shop.md「实时同步」）。"""
    return shop_live.stream_response(request)


@router.get("/{store_id}")
def store(store_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    s = _store(db, store_id)
    products = shop.products_for_sale(db, s.id)
    reviews = shop_review.listing(db, [s.id], days=REVIEWS_SHOWN_DAYS, limit=10)
    links = photos.link_map(db, nearby.SERVICE, review_photo_ids(reviews))
    near = shop_review.nearby_shop_of(db, s.id)
    shots = photos.link_map(db, shop_media.SERVICE, [p.thumb_id for p in products if p.thumb_id])
    return {
        **store_for_resident(s, shop.open_now(s), len(products)),
        "items": [product_for_resident(p, shots) for p in products],
        # 评分、评价两处合起来（线上下单、到店买单，D-224），和「社区 → 附近」这家店显示的一样
        "rating": shop_review.summary(db, [s.id], days=None),
        "reviews": [review_for_resident(r, links) for r in reviews],
        "nearby_shop_id": near.id if near else None,
        "coupons": _coupons_at(db, me, s),
        "booking": _booking_at(db, me, s),
        # 线上付的门店下单就要付钱（D-235）：店铺页的确认框按这个换说法
        "pay_mode": s.pay_mode,
    }


def _booking_at(db: Session, me: Resident, s: MerchantStore) -> dict:
    """店铺页的排号、预约：开没开、现在几位在排、我的号、我约的（今天起还没到的）。"""
    setting = shop_booking.setting_of(db, s)
    t = shop_booking.my_ticket(db, me, s)
    return {
        "queue_on": setting.queue_on,
        "booking_on": setting.booking_on,
        "waiting": shop_booking.waiting_count(db, s) if setting.queue_on else 0,
        "my_ticket": queue_for_resident(t, shop_booking.ahead(db, t)) if t else None,
        "my_bookings": [booking_for_resident(b) for b in shop_booking.upcoming(db, me, s)],
        "days": [d.isoformat() for d in shop_booking.book_days()] if setting.booking_on else [],
    }


@router.post("/{store_id}/queue", status_code=201)
def take_number(store_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """取号（门店开了排号、正在营业）。返回店铺页的排号预约这一块。"""
    s = _store(db, store_id)
    shop_booking.take(db, me, s)
    db.commit()
    shop_live.publish("queue", s.id)
    return _booking_at(db, me, s)


@router.post("/queue/{ticket_id}/cancel")
def leave_queue(ticket_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    t = db.get(ShopQueue, ticket_id)
    if not t or t.resident_id != me.id:
        raise HTTPException(404, "没有这个号")
    shop_booking.resident_leave(t)
    db.commit()
    shop_live.publish("queue", t.store_id)
    return _booking_at(db, me, t.store)


@router.get("/{store_id}/slots")
def slots(store_id: int, day: date, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """这一天每个时段还能约几位（过了的 past=true）。"""
    s = _store(db, store_id)
    if not shop_booking.setting_of(db, s).booking_on:
        raise HTTPException(409, "这家店没开预约")
    return shop_booking.availability(db, s, day)


class BookIn(BaseModel):
    day: date
    slot: str
    note: str = ""


@router.post("/{store_id}/bookings", status_code=201)
def book(store_id: int, body: BookIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    s = _store(db, store_id)
    shop_booking.book(db, me, s, body.day, body.slot, body.note)
    db.commit()
    shop_live.publish("booking", s.id)
    return _booking_at(db, me, s)


@router.post("/bookings/{booking_id}/cancel")
def cancel_booking(booking_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    b = db.get(ShopBooking, booking_id)
    if not b or b.resident_id != me.id:
        raise HTTPException(404, "没有这个预约")
    shop_booking.resident_cancel(b)
    db.commit()
    shop_live.publish("booking", b.store_id)
    return _booking_at(db, me, b.store)


class LineIn(BaseModel):
    product_id: int
    qty: int


class OrderIn(BaseModel):
    items: list[LineIn] = Field(default_factory=list)
    mode: str
    note: str = ""


@router.post("/{store_id}/orders", status_code=201)
def place(store_id: int, body: OrderIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = shop.place_order(
        db, me, _store(db, store_id), [(x.product_id, x.qty) for x in body.items], body.mode, body.note
    )
    db.commit()
    shop_live.publish("order", order.store_id)
    return _order(db, order)


@router.get("/orders/{order_id}/payment")
def order_payment(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """线上付的单：给居民前端付款用的参数（模拟支付是确认地址，微信是 JSAPI 参数，A2-48）。线下付的返回 none。"""
    order = _mine(db, me, order_id)
    shop_money.ensure_payable(db, order)
    if order.pay_status != "unpaid" or not order.pay_no:
        return {"pay_status": order.pay_status, "prepay": None}
    pay = payments.by_no(db, order.pay_no)
    return {
        "pay_status": order.pay_status,
        "pay_no": order.pay_no,
        "amount_fen": pay.amount_fen,
        "expires_at": iso(pay.expires_at),
        "prepay": payments.prepay(pay),
    }
