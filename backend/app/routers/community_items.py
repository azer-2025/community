"""闲置转让接口（D-251）：发布、列表、我想要、同意/拒绝、成交、取消、站内私信。"""

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import community as rules
from ..services import community_items as svc
from ..services import community_money
from ..services import photos as photo_svc
from ..timeutil import iso

router = APIRouter(prefix="/api/community/items", tags=["闲置转让"])


class CreateIn(BaseModel):
    delivery: str = Field(default="自提", pattern="^(自提|包邮)$")
    kind: str = Field(default="goods", pattern="^(goods|house)$")
    unit: str = Field(default="次", max_length=6)
    title: str = Field(min_length=1, max_length=40)
    category: str = "other"
    description: str = ""
    price_fen: int = Field(0, ge=0, le=100000000)
    photos: list[str] = Field(default_factory=list)


class ItemEditIn(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=40)
    category: str | None = None
    description: str | None = Field(default=None, max_length=1000)
    price_fen: int | None = Field(default=None, ge=0, le=100000000)
    photos: list[str] | None = None
    place: str | None = Field(default=None, max_length=120)
    delivery: str | None = Field(default=None, pattern="^(自提|包邮)$")
    kind: str | None = Field(default=None, pattern="^(goods|house)$")
    unit: str | None = Field(default=None, max_length=6)


class RequestIn(BaseModel):
    note: str = Field("", max_length=200)


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=300)


def out(item, urls: list[str] | None = None) -> dict:
    return {
        "id": item.id,
        "title": item.title,
        "category": item.category,
        "category_name": rules.ITEM_CATEGORIES.get(item.category, item.category),
        "description": item.description,
        "price_fen": item.price_fen,
        "place": getattr(item, "place", "") or "",
        "delivery": getattr(item, "delivery", "自提") or "自提",
        "kind": getattr(item, "kind", "goods") or "goods",
        "unit": getattr(item, "unit", "次") or "次",
        "photos": urls or [],
        "view_count": getattr(item, "view_count", 0) or 0,
        "status": item.status,
        "review_note": item.review_note,
        "status_name": rules.ITEM_STATUS.get(item.status, item.status),
        "owner_id": item.owner_id,
        "created_at": iso(item.created_at),
    }


def order_out(order) -> dict:
    return {
        "id": order.id,
        "item_id": order.item_id,
        "buyer_id": order.borrower_id,
        "status": order.status,
        "note": order.note,
        "title": order.title,
        "price_fen": order.price_fen,
        "pay_status": order.pay_status,
        "pay_status_name": rules.ORDER_PAY_STATUS.get(order.pay_status, order.pay_status),
        "pay_no": order.pay_no,
        "paid_fen": order.paid_fen,
        "refunded_fen": order.refunded_fen,
        "need_pay": order.pay_status == "unpaid",
        "paid_at": iso(order.paid_at),
        "at": iso(order.created_at),
    }


@router.get("")
def list_items(
    q: str = Query(default="", max_length=40),
    sort: str = Query(default="latest", pattern="^(latest|cheap|expensive)$"),
    category: str = "",
    kind: str = "",
    cursor: int | None = None,
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
):
    items = svc.list_items(db, category=category, kind=kind, q=q, sort=sort, cursor=cursor, limit=limit)
    ids = [int(x) for i in items for x in (i.photos or []) if str(x).isdigit()]
    urls = photo_svc.link_map(db, "community", ids) if ids else {}
    return [out(i, [urls[int(x)] for x in (i.photos or []) if str(x).isdigit() and int(x) in urls]) for i in items]


@router.post("")
def create(body: CreateIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = svc.create(
        db,
        me,
        title=body.title,
        category=body.category,
        description=body.description,
        price_fen=body.price_fen,
        photos_in=body.photos,
        delivery=body.delivery,
        kind=body.kind,
        unit=body.unit,
    )
    urls = photo_svc.link_map(db, "community", [int(x) for x in (item.photos or [])])
    return out(item, [urls[int(x)] for x in (item.photos or []) if int(x) in urls])


@router.post("/{item_id}/request")
def request(
    item_id: int, body: RequestIn | None = None, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """我想要：一件东西只有一个买家抢得到，其余 409。"""
    return order_out(svc.request(db, me, item_id, note=(body or RequestIn()).note))


@router.get("/orders/{order_id}/payment")
def order_payment(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """买家取这单的收银台；免费 / 已经付过返回 need_pay=false。"""
    order = svc.buyer_order(db, me, order_id)
    return community_money.payment_info(db, order)


@router.post("/orders/{order_id}/agree")
def agree(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.agree(db, me, order_id))


@router.post("/orders/{order_id}/reject")
def reject(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.reject(db, me, order_id))


@router.post("/orders/{order_id}/complete")
def complete(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """成交：线上付的订单要付好了才能点；平台只记状态，不自动打款给卖家。"""
    return order_out(svc.complete(db, me, order_id))


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_out(svc.cancel(db, me, order_id))


@router.post("/{item_id}/off")
def take_off(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """卖家下架（卖掉了或者不卖了）。"""
    return out(svc.take_off(db, me, item_id))


@router.get("/{item_id}/messages")
def list_messages(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """和卖家的私信（不显示手机号）。"""
    return svc.messages_out(svc.messages_of(db, me, item_id), me.id)


@router.post("/{item_id}/messages")
def send_message(
    item_id: int, body: MessageIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """给卖家发消息；卖家回最后一个找他的买家。"""
    row = svc.send_message(db, me, item_id, body.body)
    return {"id": row.id, "at": iso(row.created_at)}


@router.get("/threads")
def threads(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的闲置私信会话。"""
    return svc.threads(db, me)


@router.get("/mine")
def mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return svc.orders_of(db, me)


@router.post("/{item_id}/fav")
def toggle_fav(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """收藏 / 取消收藏（D-297）。"""
    return svc.toggle_favorite(db, me, item_id)


@router.get("/favorites/mine")
def my_favorites(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我收藏的闲置。"""
    rows = svc.list_favorites(db, me)
    urls = photo_svc.link_map(db, "community", [int(x) for it in rows for x in (it.photos or [])])
    return [out(it, [urls[int(x)] for x in (it.photos or []) if int(x) in urls]) for it in rows]


@router.get("/{item_id}")
def item_detail(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """单品详情：带浏览数、是否已收藏、我的订单状态（D-316）。"""
    data = svc.detail(db, me, item_id)
    item = data["item"]
    urls = photo_svc.link_map(db, "community", [int(x) for x in (item.photos or [])])
    payload = out(item, [urls[int(x)] for x in (item.photos or []) if int(x) in urls])
    payload.update(
        {
            "favorited": data["favorited"],
            "my_order": data["my_order"],
            "is_owner": data["is_owner"],
        }
    )
    return payload


@router.put("/{item_id}")
def edit_item(item_id: int, body: ItemEditIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """编辑自己的闲置，改完重新提交审核（D-318）。"""
    item = svc.edit_item(db, me, item_id, body.model_dump(exclude_none=True))
    urls = photo_svc.link_map(db, "community", [int(x) for x in (item.photos or [])])
    return out(item, [urls[int(x)] for x in (item.photos or []) if int(x) in urls])


@router.post("/{item_id}/on")
def relist_item(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """重新上架（D-318）。"""
    item = svc.relist(db, me, item_id)
    urls = photo_svc.link_map(db, "community", [int(x) for x in (item.photos or [])])
    return out(item, [urls[int(x)] for x in (item.photos or []) if int(x) in urls])


@router.delete("/{item_id}/photos/{index}")
def remove_photo(item_id: int, index: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删掉自己发布的某一张图（D-322）：index 从 0 开始。"""
    item = svc.remove_photo(db, me, item_id, index)
    urls = photo_svc.link_map(db, "community", [int(x) for x in (item.photos or [])])
    return out(item, [urls[int(x)] for x in (item.photos or []) if int(x) in urls])
