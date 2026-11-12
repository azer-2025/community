"""周边好店优惠券（D-219，docs/rules/shop.md「优惠券」）：店长发满减券，居民在店铺页领，下单自动用省钱最多的一张。

券用没用掉不另存状态：有没取消的订单挂着这张券（ShopOrder.coupon_claim_id）就是用掉了，订单取消券自然回来。
"""

from collections import Counter
from datetime import date

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.merchant import MerchantStore, MerchantUser
from ..models.shop import ShopCoupon, ShopCouponClaim, ShopOrder
from ..rules.shop import (
    COUPON_ACTIVE_MAX,
    COUPON_CUT_MAX_FEN,
    COUPON_DAYS_MAX,
    COUPON_PER_RESIDENT,
    COUPON_SHOWN,
    COUPON_STATUS,
    COUPON_TOTAL_MAX,
    PAY_MIN_FEN,
)
from ..timeutil import cn_today, utcnow


def off_for(c: ShopCoupon, total_fen: int) -> int:
    """这张券对这个金额能减多少：不到门槛减 0；减完至少付 PAY_MIN_FEN。"""
    if total_fen < c.threshold_fen:
        return 0
    return max(0, min(c.cut_fen, total_fen - PAY_MIN_FEN))


def state(c: ShopCoupon, claimed: int, today: date | None = None) -> str:
    """页面上显示的状态：已停发 / 已结束 / 未开始 / 已领完 / 发放中（名字见 COUPON_STATUS、COUPON_SHOWN）。"""
    today = today or cn_today()
    if c.status == "stopped":
        return "stopped"
    if today > c.end_on:
        return "ended"
    if today < c.start_on:
        return "pending"
    if claimed >= c.total:
        return "full"
    return "active"


def state_name(key: str) -> str:
    return COUPON_STATUS.get(key) or COUPON_SHOWN[key]


# ---------- 店长发券、停发 ----------


def create(
    db: Session,
    user: MerchantUser,
    store_id: int | None,
    threshold_fen: int,
    cut_fen: int,
    total: int,
    start_on: date,
    end_on: date,
) -> ShopCoupon:
    merchant = user.merchant
    if store_id is not None and store_id not in {s.id for s in merchant.stores}:
        raise HTTPException(404, "没有这家门店")
    if not 1 <= cut_fen <= COUPON_CUT_MAX_FEN:
        raise HTTPException(400, f"减多少要在 0.01～{COUPON_CUT_MAX_FEN // 100} 元之间")
    if threshold_fen < 0:
        raise HTTPException(400, "门槛不能是负数，无门槛填 0")
    if threshold_fen and cut_fen >= threshold_fen:
        raise HTTPException(400, "减的钱要比门槛少")
    if not 1 <= total <= COUPON_TOTAL_MAX:
        raise HTTPException(400, f"发 1～{COUPON_TOTAL_MAX} 张")
    today = cn_today()
    if end_on < start_on:
        raise HTTPException(400, "截止日期不能早于开始日期")
    if end_on < today:
        raise HTTPException(400, "截止日期已经过了")
    if (end_on - start_on).days + 1 > COUPON_DAYS_MAX:
        raise HTTPException(400, f"从开始到截止最多 {COUPON_DAYS_MAX} 天")
    live = db.scalar(
        select(func.count())
        .select_from(ShopCoupon)
        .where(ShopCoupon.merchant_id == merchant.id, ShopCoupon.status == "active", ShopCoupon.end_on >= today)
    )
    if live >= COUPON_ACTIVE_MAX:
        raise HTTPException(409, f"同时在发的券最多 {COUPON_ACTIVE_MAX} 种，先停掉不要的")
    c = ShopCoupon(
        merchant_id=merchant.id,
        store_id=store_id,
        threshold_fen=threshold_fen,
        cut_fen=cut_fen,
        total=total,
        start_on=start_on,
        end_on=end_on,
        status="active",
        created_by=user.id,
    )
    db.add(c)
    db.flush()
    return c


def stop(c: ShopCoupon) -> None:
    """停发：不能再领，已经领了的照常能用到截止日。"""
    if c.status == "stopped":
        raise HTTPException(400, "这种券已经停发了")
    c.status, c.stopped_at = "stopped", utcnow()


# ---------- 统计 ----------


def _claimed(db: Session, coupon_ids: list[int]) -> Counter:
    if not coupon_ids:
        return Counter()
    rows = db.execute(
        select(ShopCouponClaim.coupon_id, func.count())
        .where(ShopCouponClaim.coupon_id.in_(coupon_ids))
        .group_by(ShopCouponClaim.coupon_id)
    ).all()
    return Counter(dict(rows))


def stats(db: Session, coupons: list[ShopCoupon]) -> dict[int, dict]:
    """每种券：领了几张、用了几张（没取消的单）、这些单实付多少、券减了多少（商户出的钱）。"""
    ids = [c.id for c in coupons]
    claimed = _claimed(db, ids)
    out = {i: {"claimed": claimed[i], "used": 0, "gmv_fen": 0, "cost_fen": 0} for i in ids}
    if ids:
        rows = db.execute(
            select(ShopCouponClaim.coupon_id, ShopOrder.total_fen, ShopOrder.discount_fen)
            .join(ShopOrder, ShopOrder.coupon_claim_id == ShopCouponClaim.id)
            .where(ShopCouponClaim.coupon_id.in_(ids), ShopOrder.status != "cancelled")
        ).all()
        for cid, total, off in rows:
            s = out[cid]
            s["used"] += 1
            s["gmv_fen"] += total - off
            s["cost_fen"] += off
    return out


def of_merchant(db: Session, merchant_id: int) -> list[ShopCoupon]:
    return list(
        db.scalars(select(ShopCoupon).where(ShopCoupon.merchant_id == merchant_id).order_by(ShopCoupon.id.desc()))
    )


# ---------- 居民领券、用券 ----------


def _for_store(store: MerchantStore):
    """能在这家门店用的券：发给这家门店的，加上同一商户发给全部门店的。"""
    return or_(
        ShopCoupon.store_id == store.id,
        (ShopCoupon.store_id.is_(None)) & (ShopCoupon.merchant_id == store.merchant_id),
    )


def shown_at(db: Session, store: MerchantStore) -> list[ShopCoupon]:
    """店铺页上列的券：没停发、在日期里的（领完的也列，显示已领完）。"""
    today = cn_today()
    return list(
        db.scalars(
            select(ShopCoupon)
            .where(
                _for_store(store),
                ShopCoupon.status == "active",
                ShopCoupon.start_on <= today,
                ShopCoupon.end_on >= today,
            )
            .order_by(ShopCoupon.threshold_fen, ShopCoupon.id)
        )
    )


def used_claim_ids(db: Session, claim_ids: list[int]) -> set[int]:
    if not claim_ids:
        return set()
    return set(
        db.scalars(
            select(ShopOrder.coupon_claim_id).where(
                ShopOrder.coupon_claim_id.in_(claim_ids), ShopOrder.status != "cancelled"
            )
        )
    )


def claims_of(db: Session, resident: Resident, coupon_ids: list[int] | None = None) -> list[ShopCouponClaim]:
    q = select(ShopCouponClaim).where(ShopCouponClaim.resident_id == resident.id)
    if coupon_ids is not None:
        q = q.where(ShopCouponClaim.coupon_id.in_(coupon_ids))
    return list(db.scalars(q.order_by(ShopCouponClaim.claimed_at.desc())))


def claim(db: Session, resident: Resident, c: ShopCoupon) -> ShopCouponClaim:
    key = state(c, _claimed(db, [c.id])[c.id])
    if key != "active":
        raise HTTPException(400, f"这张券{state_name(key)}，领不了")
    mine = db.scalar(
        select(func.count())
        .select_from(ShopCouponClaim)
        .where(ShopCouponClaim.coupon_id == c.id, ShopCouponClaim.resident_id == resident.id)
    )
    if mine >= COUPON_PER_RESIDENT:
        raise HTTPException(409, "这张券已经领过了")
    got = ShopCouponClaim(coupon_id=c.id, resident_id=resident.id)
    db.add(got)
    db.flush()
    return got


def usable(db: Session, resident: Resident, store: MerchantStore) -> list[ShopCouponClaim]:
    """这位居民在这家店现在能用的券：领了、没用掉、在日期里（停发了的照样能用）。"""
    today = cn_today()
    claims = list(
        db.scalars(
            select(ShopCouponClaim)
            .join(ShopCoupon, ShopCoupon.id == ShopCouponClaim.coupon_id)
            .where(
                ShopCouponClaim.resident_id == resident.id,
                _for_store(store),
                ShopCoupon.start_on <= today,
                ShopCoupon.end_on >= today,
            )
        )
    )
    used = used_claim_ids(db, [x.id for x in claims])
    return [x for x in claims if x.id not in used]


def best(claims: list[ShopCouponClaim], total_fen: int) -> tuple[ShopCouponClaim | None, int]:
    """省钱最多的一张；一样多的先用快到期的。一张都用不上返回 (None, 0)。"""
    picked, off = None, 0
    for x in sorted(claims, key=lambda x: (x.coupon.end_on, x.id)):
        o = off_for(x.coupon, total_fen)
        if o > off:
            picked, off = x, o
    return picked, off


def apply(db: Session, order: ShopOrder, resident: Resident, store: MerchantStore) -> None:
    """下单时自动用券：记下用了哪张、减了多少。"""
    picked, off = best(usable(db, resident, store), order.total_fen)
    order.coupon_claim_id, order.discount_fen = (picked.id if picked else None), off
