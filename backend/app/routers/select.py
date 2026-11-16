"""社区优选（A，D-146）：居民端接口，用居民会话令牌。规则见 docs/rules/select.md。

每日优选、节日礼盒的商品列表和详情，产地溯源列表和详情；下单（购物车一次结算几样，或直接预订一样）、取消、我的订单；
拼团接龙列表和详情、发起、参加（改份数）、撤回。商品由社区运营后台上架（待做），现在只有演示数据；不接线上支付，取货时付。
"""

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.select import SelectGroup, SelectJoin, SelectOrder, SelectOrigin, SelectProduct
from ..rules import select as rules
from ..serial.select import group_out, order_out, origin_out, product_brief
from ..services import select as svc
from ..timeutil import cn_iso, utcnow

router = APIRouter(prefix="/api/select", tags=["社区优选"])


@router.get("/meta")
def meta():
    """分类、节日、自提点和取货时间、限制、付款方式、状态名。"""
    cutoff, pickup = svc.batch(utcnow())
    return {
        "categories": rules.CATEGORIES,
        "festivals": rules.FESTIVALS,
        "ways": rules.WAYS,
        "delivery_note": rules.DELIVERY_NOTE,
        "pickup_point": rules.PICKUP_POINT,
        "pickup_hours": rules.PICKUP_HOURS,
        "cutoff_hour": rules.CUTOFF_HOUR,
        "batch": {"cutoff_at": cn_iso(cutoff), "pickup_on": pickup.isoformat()},
        "pay": rules.PAY,
        "order_statuses": rules.ORDER_STATUSES,
        "group_statuses": rules.GROUP_STATUSES,
        "limits": {
            "qty": rules.QTY_MAX,
            "title": rules.GROUP_TITLE_MAX,
            "intro": rules.GROUP_INTRO_MAX,
            "target_min": rules.GROUP_TARGET_MIN,
            "target_max": rules.GROUP_TARGET_MAX,
            "price_max": rules.GROUP_PRICE_MAX_YUAN,
            "days_max": rules.GROUP_DAYS_MAX,
            "hours_min": rules.GROUP_HOURS_MIN,
            "join_qty": rules.JOIN_QTY_MAX,
        },
    }


def _origins(db: Session, ids: list[int]) -> dict[int, SelectOrigin]:
    if not ids:
        return {}
    return {o.product_id: o for o in db.scalars(select(SelectOrigin).where(SelectOrigin.product_id.in_(ids)))}


def _briefs(db: Session, products: list[SelectProduct]) -> list[dict]:
    now = utcnow()
    ids = [p.id for p in products]
    sold, origins = svc.booked(db, ids, now), _origins(db, ids)
    return [product_brief(p, sold[p.id], *svc.cutoff_of(p, now), origins.get(p.id)) for p in products]


def _product(db: Session, product_id: int) -> SelectProduct:
    p = db.get(SelectProduct, product_id)
    if p is None or not p.on_sale:
        raise HTTPException(404, "这样东西下架了")
    return p


@router.get("/products")
def list_products(
    kind: str = Query("daily", pattern="^(daily|gift)$"),
    category: str = "",
    festival: str = "",
    _: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """每日优选（kind=daily，可按 category 筛）或节日礼盒（kind=gift，可按 festival 筛），按运营排的顺序。"""
    q = select(SelectProduct).where(SelectProduct.kind == kind, SelectProduct.on_sale)
    if category:
        q = q.where(SelectProduct.category == category)
    if festival:
        q = q.where(SelectProduct.festival == festival)
    return {"items": _briefs(db, list(db.scalars(q.order_by(SelectProduct.sort, SelectProduct.id))))}


@router.get("/products/{product_id}")
def get_product(product_id: int, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """商品详情：规格、介绍、礼盒内容、产地摘要（有溯源的能点进去看）、取货方式、付款方式。"""
    p = _product(db, product_id)
    out = _briefs(db, [p])[0]
    origin = _origins(db, [p.id]).get(p.id)
    out.update(
        {
            "intro": p.intro,
            "contents": p.contents,
            "origin": origin_out(origin) if origin else None,
            "pickup_point": rules.PICKUP_POINT,
            "pickup_hours": rules.PICKUP_HOURS,
            "pay": rules.PAY,
        }
    )
    return out


@router.get("/origins")
def list_origins(_: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """有产地溯源的商品：商品摘要 + 产地、基地、采摘 / 出厂日期、检测结论。"""
    rows = db.execute(
        select(SelectProduct, SelectOrigin)
        .join(SelectOrigin, SelectOrigin.product_id == SelectProduct.id)
        .where(SelectProduct.on_sale)
        .order_by(SelectProduct.kind.desc(), SelectProduct.sort, SelectProduct.id)
    ).all()
    briefs = _briefs(db, [p for p, _ in rows])
    for b, (_, o) in zip(briefs, rows, strict=True):
        b["origin"] = {
            "place": o.place,
            "farm": o.farm,
            "made_kind": o.made_kind,
            "made_on": o.made_on.isoformat(),
            "verdict": o.verdict,
        }
    return {"items": briefs}


@router.get("/origins/{product_id}")
def get_origin(product_id: int, _: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一样商品的溯源：产地、农户 / 基地、采摘日期、检测报告（检测项和结论）、溯源时间轴。"""
    p = _product(db, product_id)
    origin = _origins(db, [p.id]).get(p.id)
    if origin is None:
        raise HTTPException(404, "这样东西还没有溯源信息")
    out = _briefs(db, [p])[0]
    out["origin"] = origin_out(origin)
    return out


# ---- 订单 ----


class OrderItem(BaseModel):
    product_id: int
    qty: int = Field(ge=1, le=99)


class OrderIn(BaseModel):
    items: list[OrderItem] = Field(min_length=1, max_length=30, description="购物车一次结算几样；直接预订就一样")
    way: str = Field("pickup", description="pickup 到自提点取 / delivery 送货上门（只有礼盒能送）")


def _orders_out(db: Session, orders: list[SelectOrder]) -> list[dict]:
    now = utcnow()
    products = {
        p.id: p for p in db.scalars(select(SelectProduct).where(SelectProduct.id.in_({o.product_id for o in orders})))
    }
    return [order_out(o, products[o.product_id], svc.can_cancel(o, now)) for o in orders]


@router.post("/orders")
def create_orders(body: OrderIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """下单。有一样不行（下架、截止、份数不对、订完了）就全都不下，返回 400 / 404 / 409 和是哪一样。"""
    orders = svc.place_orders(db, me, [(i.product_id, i.qty) for i in body.items], body.way, utcnow())
    db.commit()
    return {"orders": _orders_out(db, orders), "pay": rules.PAY}


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """取消：只有「已预订」且没过截单时间的能取消。"""
    o = svc.cancel_order(db, me, order_id, utcnow())
    db.commit()
    return _orders_out(db, [o])[0]


@router.get("/mine")
def mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的订单（预订，新的在前）和我参加的接龙（包括我发起的）。"""
    orders = list(
        db.scalars(
            select(SelectOrder)
            .where(SelectOrder.resident_id == me.id)
            .order_by(SelectOrder.created_at.desc())
            .limit(50)
        )
    )
    group_ids = list(
        db.scalars(
            select(SelectJoin.group_id).where(SelectJoin.resident_id == me.id, SelectJoin.withdrawn_at.is_(None))
        )
    )
    groups = list(
        db.scalars(select(SelectGroup).where(SelectGroup.id.in_(group_ids)).order_by(SelectGroup.deadline.desc()))
    )
    return {
        "orders": _orders_out(db, orders) if orders else [],
        "groups": _groups_out(db, groups, me, False),
        "pay": rules.PAY,
    }


# ---- 拼团接龙 ----


def _groups_out(db: Session, groups: list[SelectGroup], me: Resident, full: bool) -> list[dict]:
    now = utcnow()
    joins = svc.joins_of(db, [g.id for g in groups])
    people = {g.resident_id for g in groups} | {j.resident_id for js in joins.values() for j in js}
    names, places = svc.nicknames(db, people), svc.buildings(db, people)
    return [
        group_out(g, joins[g.id], svc.group_status(g, len(joins[g.id]), now), now, me.id, names, places, full)
        for g in groups
    ]


@router.get("/groups")
def list_groups(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """接龙列表：没截止的按截止时间先后，后面跟最近 7 天截止的。"""
    now = utcnow()
    live = db.scalars(select(SelectGroup).where(SelectGroup.deadline > now).order_by(SelectGroup.deadline))
    ended = db.scalars(
        select(SelectGroup)
        .where(SelectGroup.deadline <= now, SelectGroup.deadline > now - timedelta(days=7))
        .order_by(SelectGroup.deadline.desc())
    )
    return {"items": _groups_out(db, [*live, *ended], me, False)}


@router.get("/groups/{group_id}")
def get_group(group_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """接龙详情：完整接龙名单（1. 2. 3. 按先后）、我接了几份。"""
    return _groups_out(db, [svc.get_group(db, group_id)], me, True)[0]


class GroupIn(BaseModel):
    title: str = Field(max_length=100)
    price: float = Field(gt=0, description="元，一份多少钱")
    unit: str = Field("份", max_length=10)
    target: int = Field(description="成团人数")
    deadline: datetime = Field(description="截止时间；不带时区的按北京时间")
    intro: str = Field("", max_length=1000)
    emoji: str = Field("", max_length=8)
    qty: int = Field(1, description="发起人自己接几份")


@router.post("/groups")
def create_group(body: GroupIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """发起接龙：发起人自己接第 1 个。字数、价钱、人数、截止时间不合规返回 400。"""
    g = svc.create_group(db, me, **body.model_dump(), now=utcnow())
    db.commit()
    return _groups_out(db, [g], me, True)[0]


class JoinIn(BaseModel):
    qty: int = Field(description="接几份")


@router.post("/groups/{group_id}/join")
def join_group(group_id: int, body: JoinIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """参加接龙；已经接了的就是改份数。截止了 400。"""
    g = svc.get_group(db, group_id)
    svc.join(db, me, g, body.qty, utcnow())
    db.commit()
    return _groups_out(db, [g], me, True)[0]


@router.post("/groups/{group_id}/withdraw")
def withdraw_group(group_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """撤回接龙：截止前能撤，发起人不能撤。"""
    g = svc.get_group(db, group_id)
    svc.withdraw(db, me, g, utcnow())
    db.commit()
    return _groups_out(db, [g], me, True)[0]
