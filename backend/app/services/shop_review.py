"""周边好店的评价（D-217，docs/rules/shop.md「评价」）：居民给已完成的单打分，商户回复；AI 店长拟的回复先存草稿。

入驻门店的评价还有一处来（D-224）：附近店铺页到店买单后评的（nearby_review，nearby_shop.store_id 指向门店）。
商户端「点评」、AI 店长、店铺页的评分两处一起算，每条带来源 REVIEW_SOURCES。
"""

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.merchant import MerchantUser
from ..models.nearby import NearbyReview, NearbyShop
from ..models.shop import ShopOrder, ShopReview
from ..rules.shop import (
    LOW_STARS,
    REPLY_MAX,
    REVIEW_DAYS,
    REVIEW_LIST_DAYS,
    REVIEW_SOURCES,
    REVIEW_STARS,
    REVIEW_TEXT_MAX,
)
from ..timeutil import utcnow
from . import merchant as merchant_svc
from . import nearby

Review = ShopReview | NearbyReview


def can_review(order: ShopOrder, review: ShopReview | None) -> bool:
    return (
        review is None
        and order.status == "done"
        and order.done_at is not None
        and utcnow() - order.done_at <= timedelta(days=REVIEW_DAYS)
    )


def of_order(db: Session, order: ShopOrder) -> ShopReview | None:
    return db.scalar(select(ShopReview).where(ShopReview.order_id == order.id))


def add(db: Session, me: Resident, order: ShopOrder, stars: int, text: str) -> ShopReview:
    """居民评一单（不 commit）。"""
    lo, hi = REVIEW_STARS
    if not lo <= stars <= hi:
        raise HTTPException(400, f"请打 {lo}～{hi} 星")
    text = text.strip()
    if len(text) > REVIEW_TEXT_MAX:
        raise HTTPException(400, f"评价最多 {REVIEW_TEXT_MAX} 个字")
    if of_order(db, order):
        raise HTTPException(409, "这一单已经评价过了")
    if not can_review(order, None):
        raise HTTPException(409, f"完成后 {REVIEW_DAYS} 天内的订单才能评价")
    r = ShopReview(order_id=order.id, store_id=order.store_id, resident_id=me.id, stars=stars, text=text)
    db.add(r)
    db.flush()
    shop = nearby_shop_of(db, order.store_id)
    if shop:
        nearby.recount(db, shop)  # 附近店铺页的评分也算上这条
    merchant_svc.tell_low_review(db, order.store, stars, text, "shop")
    return r


def nearby_shop_of(db: Session, store_id: int) -> NearbyShop | None:
    """门店在「社区 → 附近」的店铺主页（入驻了才有）。"""
    return db.scalar(select(NearbyShop).where(NearbyShop.store_id == store_id))


def source_of(r: Review) -> str:
    return "shop" if isinstance(r, ShopReview) else "nearby"


def store_id_of(r: Review) -> int | None:
    return r.store_id if isinstance(r, ShopReview) else r.shop.store_id


def stars_of(r: Review) -> int:
    return r.stars if isinstance(r, ShopReview) else r.rating


def get(db: Session, source: str, review_id: int) -> Review | None:
    if source not in REVIEW_SOURCES:
        raise HTTPException(400, f"评价来源只有 {'、'.join(REVIEW_SOURCES)}")
    return db.get(ShopReview if source == "shop" else NearbyReview, review_id)


def listing(
    db: Session,
    store_ids: list[int],
    *,
    stars_max: int | None = None,
    unreplied: bool = False,
    days: int | None = REVIEW_LIST_DAYS,
    limit: int = 50,
) -> list[Review]:
    """这几家门店最近 days 天的评价（线上下单、到店买单两处），新的在前。days 为空 = 全部。"""
    since = utcnow() - timedelta(days=days) if days is not None else None
    online = select(ShopReview).where(ShopReview.store_id.in_(store_ids))
    shop_ids = select(NearbyShop.id).where(NearbyShop.store_id.in_(store_ids))
    offline = select(NearbyReview).where(NearbyReview.shop_id.in_(shop_ids))
    if since is not None:
        online = online.where(ShopReview.created_at >= since)
        offline = offline.where(NearbyReview.created_at >= since)
    if stars_max is not None:
        online = online.where(ShopReview.stars <= stars_max)
        offline = offline.where(NearbyReview.rating <= stars_max)
    if unreplied:
        online = online.where(ShopReview.reply == "")
        offline = offline.where(NearbyReview.reply == "")
    rows: list[Review] = [
        *db.scalars(online.order_by(ShopReview.created_at.desc()).limit(limit)),
        *db.scalars(offline.order_by(NearbyReview.created_at.desc()).limit(limit)),
    ]
    rows.sort(key=lambda r: (r.created_at, r.id), reverse=True)
    return rows[:limit]


def summary(db: Session, store_ids: list[int], days: int | None = REVIEW_LIST_DAYS) -> dict:
    """平均分、条数、差评数、没回复的差评数，两处合起来。days 为空 = 全部（店铺页的评分，和附近店铺页的一样）。"""
    since = utcnow() - timedelta(days=days) if days is not None else None
    total = count = low = low_open = 0
    for model, stars, where in (
        (ShopReview, ShopReview.stars, ShopReview.store_id.in_(store_ids)),
        (
            NearbyReview,
            NearbyReview.rating,
            NearbyReview.shop_id.in_(select(NearbyShop.id).where(NearbyShop.store_id.in_(store_ids))),
        ),
    ):
        q = select(
            func.coalesce(func.sum(stars), 0),
            func.count(),
            func.count().filter(stars <= LOW_STARS),
            func.count().filter(stars <= LOW_STARS, model.reply == ""),
        ).where(where)
        if since is not None:
            q = q.where(model.created_at >= since)
        t, c, lo, lo_open = db.execute(q).one()
        total, count, low, low_open = total + int(t), count + c, low + lo, low_open + lo_open
    return {
        "count": count,
        "avg": round(total / count, 1) if count else None,
        "low": low,
        "low_unreplied": low_open,
        "days": days,
    }


def _text(text: str) -> str:
    text = text.strip()
    if not text:
        raise HTTPException(400, "回复不能是空的")
    if len(text) > REPLY_MAX:
        raise HTTPException(400, f"回复最多 {REPLY_MAX} 个字")
    return text


def set_draft(review: Review, text: str) -> None:
    """AI 店长拟的回复：存成草稿，再拟一次覆盖。"""
    review.draft = _text(text)
    review.draft_at = utcnow()


def reply(review: Review, text: str, user: MerchantUser) -> None:
    """店长确认回复：居民就看得到了；草稿清掉。"""
    review.reply = _text(text)
    review.reply_at = utcnow()
    review.reply_by = user.id
    review.draft = ""
    review.draft_at = None
