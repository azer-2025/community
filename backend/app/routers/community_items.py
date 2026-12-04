"""闲置短借接口（D-249）：发布、列表、申请、同意/拒绝、借出、归还、我的借还。"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import community as rules
from ..services import community_items as svc
from ..timeutil import iso

router = APIRouter(prefix="/api/community/items", tags=["闲置短借"])


class CreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=40)
    category: str = "other"
    description: str = ""
    price_fen: int = Field(0, ge=0, le=1000000)
    photos: list[str] = Field(default_factory=list)


class RequestIn(BaseModel):
    note: str = Field("", max_length=200)


def out(item) -> dict:
    return {
        "id": item.id,
        "title": item.title,
        "category": item.category,
        "category_name": rules.ITEM_CATEGORIES.get(item.category, item.category),
        "description": item.description,
        "price_fen": item.price_fen,
        "photos": item.photos or [],
        "status": item.status,
        "status_name": rules.ITEM_STATUS.get(item.status, item.status),
        "owner_id": item.owner_id,
        "created_at": iso(item.created_at),
    }


def order_out(order) -> dict:
    return {
        "id": order.id,
        "item_id": order.item_id,
        "borrower_id": order.borrower_id,
        "status": order.status,
        "note": order.note,
        "at": iso(order.created_at),
    }


@router.get("")
def list_items(category: str = "", db: Session = Depends(get_db)):
    return [out(i) for i in svc.list_items(db, category=category)]


@router.post("")
def create(body: CreateIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return out(
        svc.create(
            db,
            me,
            title=body.title,
            category=body.category,
            description=body.description,
            price_fen=body.price_fen,
            photos=body.photos,
        )
    )


@router.post("/{item_id}/request")
def request(
    item_id: int, body: RequestIn | None = None, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """申请借用。同一件只有一个申请能抢到，其余的 409。"""
    return order_out(svc.request(db, me, item_id, note=(body or RequestIn()).note))


@router.post("/orders/{order_id}/agree")
def agree(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.agree(db, me, order_id))


@router.post("/orders/{order_id}/reject")
def reject(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.reject(db, me, order_id))


@router.post("/orders/{order_id}/borrow")
def borrow(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.mark_borrowed(db, me, order_id))


@router.post("/orders/{order_id}/return")
def give_back(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.mark_returned(db, me, order_id))


@router.get("/mine")
def mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我发布的、我借的、别人申请我东西的。"""
    return svc.orders_of(db, me)
