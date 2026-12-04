"""附近商圈（D-118，docs/rules/nearby.md）：找店、到店买单、消费后评价、「大家说」。

- 买单挂一张支付单（payments，biz=nearby），付好了买单单变成已支付，这笔才能评价。
- 评价只认付过款的买单：一笔评一次，付款后 REVIEW_WITHIN 内评。评分、评价数存在店铺上，每条新评价重算。
- 「大家说」：评价够 SUMMARY_MIN_REVIEWS 条，大模型（DeepSeek，D-009）把评价总结成几句短话，存起来；评价数变了再总结。
"""

import json
import re

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..agent.llm import complete
from ..models.houses import Resident
from ..models.nearby import NearbyOrder, NearbyReview, NearbyShop
from ..models.payments import PayOrder
from ..models.shop import ShopReview
from ..rules.nearby import (
    BILL_MAX_FEN,
    BILL_MIN_FEN,
    CATEGORIES,
    RATING_MAX,
    RATING_MIN,
    REVIEW_IMAGES_MAX,
    REVIEW_WITHIN,
    SORTS,
    SUMMARY_MIN_REVIEWS,
    SUMMARY_POINTS_MAX,
)
from ..timeutil import utcnow
from . import merchant as merchant_svc
from . import payments, photos
from .community import check_text, uploader_of

SERVICE = "nearby"
SUMMARY_PROMPT = (
    "下面是居民对小区附近一家店「{name}」的评价，一行一条。把大家说得最多的几点总结成短话，"
    f"最多 {SUMMARY_POINTS_MAX} 句，每句 4～8 个字（如「分量足」「老板实在」「排队久」），好的坏的都要有就都写，"
    "只能用评价里说过的意思，不要编。每句数一下有几条评价这么说。只输出 JSON 数组，"
    '形如 [{{"text": "分量足", "count": 5}}]，按 count 从多到少。\n\n{reviews}'
)


def rating_of(shop: NearbyShop) -> float | None:
    return round(shop.rating_sum / shop.review_count, 1) if shop.review_count else None


# ---- 找店 ----


def shops(db: Session, *, category: str = "", sort: str = "near", q: str = "") -> list[NearbyShop]:
    if category and category not in CATEGORIES:
        raise HTTPException(400, "没有这个分类")
    if sort not in SORTS:
        raise HTTPException(400, "没有这种排序")
    stmt = select(NearbyShop)
    if category:
        stmt = stmt.where(NearbyShop.category == category)
    if q.strip():
        # 检索前两边都去掉空白：居民会写「老张 牛肉面」，地址里也带空格（2026-12-03 召回评测）
        like = f"%{''.join(q.split())}%"
        flat = lambda col: func.replace(col, " ", "")  # noqa: E731 - 内联别名，可读性更好
        stmt = stmt.where(
            flat(NearbyShop.name).like(like)
            | flat(NearbyShop.sub).like(like)
            | flat(NearbyShop.address).like(like)
            | flat(NearbyShop.landmark).like(like)  # 地标：居民常说「东门」「菜市场」
        )
    rows = list(db.scalars(stmt))
    if sort == "near":
        rows.sort(key=lambda s: (s.distance_m, s.id))
    elif sort == "cheap":
        rows.sort(key=lambda s: (s.avg_fen or 10**9, s.distance_m))
    else:  # 评分高：评价少于 SUMMARY_MIN_REVIEWS 条的排在后面
        rows.sort(key=lambda s: (s.review_count < SUMMARY_MIN_REVIEWS, -(rating_of(s) or 0), -s.review_count))
    return rows


def get_shop(db: Session, shop_id: int) -> NearbyShop:
    shop = db.get(NearbyShop, shop_id)
    if shop is None:
        raise HTTPException(404, "没有这家店")
    return shop


# ---- 买单 ----


def bill(db: Session, me: Resident, shop: NearbyShop, amount_fen: int) -> tuple[NearbyOrder, PayOrder]:
    """到店买单：建买单单和支付单（同一个事务）。金额居民自己输，和收银员核对。"""
    if not BILL_MIN_FEN <= amount_fen <= BILL_MAX_FEN:
        raise HTTPException(400, f"金额要在 {BILL_MIN_FEN / 100:.2f}～{BILL_MAX_FEN // 100} 元之间")
    order = NearbyOrder(shop_id=shop.id, resident_id=me.id, amount_fen=amount_fen)
    db.add(order)
    db.flush()
    pay = payments.create(
        db, biz="nearby", biz_id=order.id, subject=f"{shop.name} 买单", amount_fen=amount_fen, resident_id=me.id
    )
    order.pay_no = pay.no
    db.commit()
    return order, pay


@payments.on_paid("nearby")
def _bill_paid(db: Session, pay: PayOrder) -> None:
    order = db.get(NearbyOrder, pay.biz_id)
    order.status, order.paid_at = "paid", pay.paid_at


@payments.on_closed("nearby")
def _bill_closed(db: Session, pay: PayOrder) -> None:
    order = db.get(NearbyOrder, pay.biz_id)
    if order.status == "unpaid":
        order.status = "closed"


def get_order(db: Session, me: Resident, order_id: int) -> NearbyOrder:
    order = db.get(NearbyOrder, order_id)
    if order is None or order.resident_id != me.id:
        raise HTTPException(404, "没有这笔买单")
    if order.status == "unpaid":
        pay = payments.by_no(db, order.pay_no)
        payments.expire(db, pay)
        db.refresh(order)
    return order


def my_orders(db: Session, me: Resident) -> list[NearbyOrder]:
    return list(
        db.scalars(
            select(NearbyOrder)
            .where(NearbyOrder.resident_id == me.id, NearbyOrder.status == "paid")
            .order_by(NearbyOrder.id.desc())
            .limit(50)
        )
    )


def reviewed_ids(db: Session, order_ids: list[int]) -> set[int]:
    if not order_ids:
        return set()
    return set(db.scalars(select(NearbyReview.order_id).where(NearbyReview.order_id.in_(order_ids))))


def can_review(order: NearbyOrder, reviewed: bool) -> str:
    """这笔买单能不能评：能评返回空串，不能返回原因。"""
    if order.status != "paid":
        return "付款后才能评价"
    if reviewed:
        return "这笔已经评价过了"
    if utcnow() - order.paid_at > REVIEW_WITHIN:
        return f"付款超过 {REVIEW_WITHIN.days} 天，不能再评价了"
    return ""


def reviewable(db: Session, me: Resident, shop: NearbyShop) -> NearbyOrder | None:
    """我在这家店最近一笔还能评价的买单（店铺页「写评价」用）。"""
    orders = list(
        db.scalars(
            select(NearbyOrder)
            .where(NearbyOrder.shop_id == shop.id, NearbyOrder.resident_id == me.id, NearbyOrder.status == "paid")
            .order_by(NearbyOrder.id.desc())
        )
    )
    done = reviewed_ids(db, [o.id for o in orders])
    return next((o for o in orders if not can_review(o, o.id in done)), None)


# ---- 评价 ----


def add_review(
    db: Session, me: Resident, order: NearbyOrder, rating: int, body: str, file_ids: list[int]
) -> NearbyReview:
    reason = can_review(order, bool(reviewed_ids(db, [order.id])))
    if reason:
        raise HTTPException(409, reason)
    if not RATING_MIN <= rating <= RATING_MAX:
        raise HTTPException(400, f"星级要在 {RATING_MIN}～{RATING_MAX} 星")
    body = body.strip()
    if not body:
        raise HTTPException(400, "说说这家店怎么样")
    if len(file_ids) > REVIEW_IMAGES_MAX:
        raise HTTPException(400, f"最多配 {REVIEW_IMAGES_MAX} 张照片")
    check_text(body)
    shots = [photos.from_upload(db, SERVICE, file_id, uploader_of(me)) for file_id in file_ids]
    review = NearbyReview(
        shop_id=order.shop_id,
        order_id=order.id,
        resident_id=me.id,
        rating=rating,
        body=body,
        photo_ids=[p.large.id for p in shots],
        thumb_ids=[p.thumb.id for p in shots],
    )
    db.add(review)
    db.flush()
    shop = db.get(NearbyShop, order.shop_id)
    recount(db, shop)
    if shop.store is not None:  # 入驻门店：差评告诉商户（D-224 后商户端能回复到店买单的评价）
        merchant_svc.tell_low_review(db, shop.store, rating, body, "nearby")
    db.commit()
    db.refresh(review)
    return review


def recount(db: Session, shop: NearbyShop) -> None:
    """评分、评价数按评价表重算（不提交）。入驻门店把周边好店线上下单的评价（shop_review）也算进来（D-224）。"""
    total, count = db.execute(
        select(func.coalesce(func.sum(NearbyReview.rating), 0), func.count()).where(NearbyReview.shop_id == shop.id)
    ).one()
    if shop.store_id is not None:
        online, n = db.execute(
            select(func.coalesce(func.sum(ShopReview.stars), 0), func.count()).where(
                ShopReview.store_id == shop.store_id
            )
        ).one()
        total, count = total + online, count + n
    shop.rating_sum, shop.review_count = int(total), int(count)


def online_review_count(db: Session, shop: NearbyShop) -> int:
    """入驻门店在周边好店线上下单的评价有几条（店铺页评价列表只列到店买单的，这几条去周边好店看）。"""
    if shop.store_id is None:
        return 0
    return db.scalar(select(func.count()).select_from(ShopReview).where(ShopReview.store_id == shop.store_id))


def reviews(db: Session, shop: NearbyShop, *, with_photos: bool = False, limit: int = 50) -> list[NearbyReview]:
    q = select(NearbyReview).where(NearbyReview.shop_id == shop.id)
    if with_photos:
        q = q.where(func.json_array_length(NearbyReview.photo_ids) > 0)
    return list(db.scalars(q.order_by(NearbyReview.id.desc()).limit(limit)))


def photo_review_count(db: Session, shop: NearbyShop) -> int:
    rows = db.scalars(select(NearbyReview.photo_ids).where(NearbyReview.shop_id == shop.id))
    return sum(1 for ids in rows if ids)


# ---- 大家说 ----


def parse_summary(text: str) -> list[dict]:
    """模型回的 JSON 数组；外面包了 ```json 的也认。格式不对返回空（这次不显示，下次再总结）。"""
    match = re.search(r"\[.*\]", text, re.S)
    try:
        items = json.loads(match.group()) if match else []
    except json.JSONDecodeError:
        return []
    out = [
        {"text": str(i["text"]).strip()[:12], "count": int(i.get("count") or 1)}
        for i in items
        if isinstance(i, dict) and str(i.get("text", "")).strip()
    ]
    return sorted(out, key=lambda i: -i["count"])[:SUMMARY_POINTS_MAX]


async def summarize(http: httpx.AsyncClient, db: Session, shop: NearbyShop) -> list[dict]:
    """「大家说」：评价不够返回空；评价数没变用存着的；变了重新总结并存起来。"""
    if shop.review_count < SUMMARY_MIN_REVIEWS:
        return []
    if shop.summary and shop.summary_of == shop.review_count:
        return shop.summary
    texts = [r.body.replace("\n", " ") for r in reviews(db, shop, limit=60)]
    reply = await complete(
        http,
        [{"role": "user", "content": SUMMARY_PROMPT.format(name=shop.name, reviews="\n".join(texts))}],
        [],
    )
    summary = parse_summary(reply.get("content") or "")
    if summary:
        shop.summary, shop.summary_of = summary, shop.review_count
        db.commit()
    return summary
