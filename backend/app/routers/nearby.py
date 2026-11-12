"""附近商圈接口（D-118，docs/rules/nearby.md）：找店、店铺主页、评价、「大家说」、到店买单、消费后评价。"""

import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules.nearby import BILL_MAX_FEN, BILL_MIN_FEN, CATEGORIES, PHOTO_MAX_MB, REVIEW_IMAGES_MAX, REVIEW_MAX, SORTS
from ..serial import nearby as out
from ..serial.payments import order_out as pay_out
from ..services import community, nearby, payments
from ..services.storage import start_upload

router = APIRouter(prefix="/api/nearby", tags=["附近商圈"])
logger = logging.getLogger(__name__)
TIMEOUT = httpx.Timeout(60.0, connect=10.0)


@router.get("/meta")
def meta(me: Resident = Depends(current_resident)):
    return {
        "categories": CATEGORIES,
        "sorts": SORTS,
        "bill": {"min_fen": BILL_MIN_FEN, "max_fen": BILL_MAX_FEN},
        "limits": {"review": REVIEW_MAX, "images": REVIEW_IMAGES_MAX, "photo_mb": PHOTO_MAX_MB},
    }


@router.get("/shops")
def list_shops(
    category: str = "",
    sort: str = "near",
    q: str = "",
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    return out.shop_cards(db, nearby.shops(db, category=category, sort=sort, q=q))


@router.get("/shops/{shop_id}")
def get_shop(shop_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return out.shop_detail(db, me, nearby.get_shop(db, shop_id))


@router.get("/shops/{shop_id}/reviews")
def list_reviews(
    shop_id: int, photos: bool = False, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    data = out.reviews_out(db, nearby.reviews(db, nearby.get_shop(db, shop_id), with_photos=photos))
    db.commit()  # 第一次出现的评价人建了社区资料
    return data


@router.get("/shops/{shop_id}/summary")
async def summary(shop_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """「大家说」：评价够了才有；评价数变了要重新总结，要几秒。模型不可用时返回空，店铺页照常看。"""
    shop = nearby.get_shop(db, shop_id)
    if not config.DEEPSEEK_API_KEY:
        return {"items": shop.summary if shop.summary_of == shop.review_count else []}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as http:
            items = await nearby.summarize(http, db, shop)
    except httpx.HTTPError as e:
        detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
        logger.error("「大家说」总结失败：%s %s", type(e).__name__, detail)
        items = []
    return {"items": items}


class BillIn(BaseModel):
    amount_fen: int


@router.post("/shops/{shop_id}/bill")
def bill(shop_id: int, body: BillIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """到店买单：返回买单单和支付单（前端按 pay.prepay 去付钱）。"""
    order, pay = nearby.bill(db, me, nearby.get_shop(db, shop_id), body.amount_fen)
    return {"order": out.order_out(order, False), "pay": {**pay_out(pay), "prepay": payments.prepay(pay)}}


@router.get("/orders")
def list_orders(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我付过款的买单，带能不能评。"""
    orders = nearby.my_orders(db, me)
    done = nearby.reviewed_ids(db, [o.id for o in orders])
    return [out.order_out(o, o.id in done) for o in orders]


@router.get("/orders/{order_id}")
def get_order(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = nearby.get_order(db, me, order_id)
    data = out.order_out(order, bool(nearby.reviewed_ids(db, [order.id])))
    if order.status == "unpaid":
        pay = payments.by_no(db, order.pay_no)
        data["pay"] = {**pay_out(pay), "prepay": payments.prepay(pay)}
    return data


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张评价照片。"""
    return start_upload(db, nearby.SERVICE, body.filename, body.content_type, body.size, community.uploader_of(me))


class ReviewIn(BaseModel):
    rating: int
    body: str = Field(max_length=REVIEW_MAX)
    file_ids: list[int] = Field(default_factory=list, max_length=REVIEW_IMAGES_MAX)


@router.post("/orders/{order_id}/review")
def add_review(order_id: int, body: ReviewIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """消费后评价：只认自己付过款、还没评过、付款 30 天内的买单。"""
    order = nearby.get_order(db, me, order_id)
    review = nearby.add_review(db, me, order, body.rating, body.body, body.file_ids)
    return out.reviews_out(db, [review])[0]


@router.get("/shops/{shop_id}/can-review")
def can_review(shop_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = nearby.reviewable(db, me, nearby.get_shop(db, shop_id))
    if order is None:
        raise HTTPException(404, "在这家店用平台买单付过款，才能评价")
    return out.order_out(order, False)
