"""周边好店 · 居民端（B，D-215，docs/rules/shop.md「下单」）：附近的店、店里的商品、下单、我的订单、取消。居民令牌。

一期不在线付款，到店自提时付、送到时付；线上付款等 A 的支付（A2-45～A2-47）合并后接。
"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..models.shop import ShopOrder, ShopProduct
from ..serial.shop import order_for_resident, product_for_resident, store_for_resident
from ..services import shop

router = APIRouter(prefix="/api/resident/shops", tags=["周边好店"])
MINE_LIMIT = 30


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
    return [order_for_resident(o) for o in rows]


def _mine(db: Session, me: Resident, order_id: int) -> ShopOrder:
    order = db.get(ShopOrder, order_id)
    if not order or order.resident_id != me.id:
        raise HTTPException(404, "没有这个订单")
    return order


@router.get("/orders/{order_id}")
def my_order(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return order_for_resident(_mine(db, me, order_id))


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    order = _mine(db, me, order_id)
    shop.resident_cancel(order)
    db.commit()
    return order_for_resident(order)


@router.get("/{store_id}")
def store(store_id: int, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    s = _store(db, store_id)
    products = shop.products_for_sale(db, s.id)
    return {
        **store_for_resident(s, shop.open_now(s), len(products)),
        "items": [product_for_resident(p) for p in products],
    }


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
    return order_for_resident(order)
