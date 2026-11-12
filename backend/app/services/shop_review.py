"""周边好店的评价（D-217，docs/rules/shop.md「评价」）：居民给已完成的单打分，商户回复；AI 店长拟的回复先存草稿。"""

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.merchant import MerchantUser
from ..models.shop import ShopOrder, ShopReview
from ..rules.shop import LOW_STARS, REPLY_MAX, REVIEW_DAYS, REVIEW_LIST_DAYS, REVIEW_STARS, REVIEW_TEXT_MAX
from ..timeutil import utcnow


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
    return r


def listing(
    db: Session,
    store_ids: list[int],
    *,
    stars_max: int | None = None,
    unreplied: bool = False,
    days: int = REVIEW_LIST_DAYS,
    limit: int = 50,
) -> list[ShopReview]:
    """这几家门店最近 days 天的评价，新的在前。"""
    q = select(ShopReview).where(
        ShopReview.store_id.in_(store_ids), ShopReview.created_at >= utcnow() - timedelta(days=days)
    )
    if stars_max is not None:
        q = q.where(ShopReview.stars <= stars_max)
    if unreplied:
        q = q.where(ShopReview.reply == "")
    return list(db.scalars(q.order_by(ShopReview.created_at.desc(), ShopReview.id.desc()).limit(limit)))


def summary(db: Session, store_ids: list[int], days: int | None = REVIEW_LIST_DAYS) -> dict:
    """平均分、条数、差评数、没回复的差评数。days 为空 = 全部（居民端店铺页用）。"""
    q = select(
        func.count(),
        func.avg(ShopReview.stars),
        func.count().filter(ShopReview.stars <= LOW_STARS),
        func.count().filter(ShopReview.stars <= LOW_STARS, ShopReview.reply == ""),
    ).where(ShopReview.store_id.in_(store_ids))
    if days is not None:
        q = q.where(ShopReview.created_at >= utcnow() - timedelta(days=days))
    count, avg, low, low_open = db.execute(q).one()
    return {
        "count": count,
        "avg": round(float(avg), 1) if avg is not None else None,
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


def set_draft(review: ShopReview, text: str) -> None:
    """AI 店长拟的回复：存成草稿，再拟一次覆盖。"""
    review.draft = _text(text)
    review.draft_at = utcnow()


def reply(review: ShopReview, text: str, user: MerchantUser) -> None:
    """店长确认回复：居民就看得到了；草稿清掉。"""
    review.reply = _text(text)
    review.reply_at = utcnow()
    review.reply_by = user.id
    review.draft = ""
    review.draft_at = None
