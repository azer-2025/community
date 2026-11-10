"""开放接口：给中台调用（D-115）。居民端只连中台，中台校验居民身份后带着居民编号来这里查服务、下单、操作自己的订单。

只认服务令牌 OPERATOR_TOKEN，不认运营账号；居民身份由中台负责，这里按 resident_id（中台的居民编号）只给看、只给动他自己的单。
"""

import hmac
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import fulfil, pricing, qualify, rules
from ..config import OPEN_TOKEN
from ..db import get_db
from ..fulfil import FlowError, is_overdue
from ..models import Community, Complaint, Provider, ServiceOrder
from ..timeutil import iso, utcnow
from .service import run_tick


def hub_caller(authorization: str = Header(default="")) -> None:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token or not hmac.compare_digest(token.encode(), OPEN_TOKEN.encode()):
        raise HTTPException(401, "缺少服务令牌或令牌不对：开放接口只给中台调用")


router = APIRouter(prefix="/api/open", tags=["open"], dependencies=[Depends(hub_caller)])

# 居民能做的动作 → 订单在哪些状态下能做
RESIDENT_ACTS = {
    "cancel": rules.CANCELLABLE,
    "urge": rules.URGEABLE,
    "check": ("finished",),
    "rate": ("checked",),
    "complain": ("serving", "finished", "checked", "closed"),
}
# 居民看到的进度：订单上的时间字段 → 说法
STEPS = [
    ("created_at", "已下单"),
    ("dispatched_at", "已派单"),
    ("accepted_at", "已接单"),
    ("arrived_at", "已上门"),
    ("finished_at", "已完工"),
    ("closed_at", "已完成"),
]


def _community(db: Session, name: str) -> Community:
    c = db.scalar(select(Community).where(Community.name == name))
    if not c:
        raise HTTPException(404, f"运营平台没有「{name}」这个小区")
    if not c.active:
        raise FlowError(f"{c.name}已停用平台服务")
    return c


@router.get("/catalog")
def catalog(community: str, db: Session = Depends(get_db)):
    """这个小区居民能下的服务：单价按此刻生效的价目；有入驻上线、覆盖这个小区的服务商才算开通（和下单时的拦截同一个口径）。"""
    c = _community(db, community)
    now = utcnow()
    by_cat: dict[str, list[Provider]] = {}
    for p in db.scalars(select(Provider).order_by(Provider.id)):
        if qualify.onboarded(p) and c.id in qualify.coverage(p):
            by_cat.setdefault(p.category, []).append(p)
    items = []
    for name, (category, _, minutes) in rules.SERVICES.items():
        provs = by_cat.get(category, [])
        items.append(
            {
                "service": name,
                "category": category,
                "price": pricing.price_of(db, "service", name, "price", now),
                "unit": "次",
                "minutes": minutes,
                "available": bool(provs),
                "providers": [{"name": p.short, "rating": p.rating} for p in provs],
            }
        )
    return {"community": c.name, "categories": rules.CATEGORIES, "items": items}


class OrderIn(BaseModel):
    community: str
    service: str
    resident_id: int
    resident: str = Field(min_length=1, max_length=40)
    address: str = Field("", max_length=60)
    appointment_at: datetime


def _mine(db: Session, no: str, resident_id: int) -> ServiceOrder:
    o = db.scalar(select(ServiceOrder).where(ServiceOrder.no == no, ServiceOrder.hub_resident_id == resident_id))
    if not o:
        raise HTTPException(404, "没有这个订单")
    return o


def resident_order(db: Session, o: ServiceOrder, now: datetime) -> dict:
    """给居民看的订单：不带服务商等级、派单得分、内部处理记录这些运营口径的东西。"""
    complaint = db.scalar(select(Complaint).where(Complaint.order_id == o.id).order_by(Complaint.id.desc()).limit(1))
    acts = [a for a, ok in RESIDENT_ACTS.items() if o.status in ok]
    if "complain" in acts and complaint and complaint.status != "closed":
        acts.remove("complain")
    return {
        "no": o.no,
        "service": o.service,
        "category": o.category,
        "amount": o.amount,
        "status": o.status,
        "status_text": rules.ORDER_STATUS[o.status],
        "provider": o.provider.short if o.provider else None,
        "address": o.address,
        "appointment_at": iso(o.appointment_at),
        "created_at": iso(o.created_at),
        "overdue": is_overdue(o, now),
        "urges": o.urges,
        "rating": o.rating,
        "comment": o.comment,
        "cancel_reason": o.cancel_reason,
        "steps": [{"text": text, "at": iso(getattr(o, field))} for field, text in STEPS],
        "actions": acts,
        "complaint": (
            {"status": complaint.status, "status_text": rules.COMPLAINT_STATUS[complaint.status]} if complaint else None
        ),
    }


@router.post("/orders", status_code=201)
def create(body: OrderIn, db: Session = Depends(get_db)):
    run_tick(db)
    c = _community(db, body.community)
    now = utcnow()
    at = body.appointment_at
    if at.tzinfo:  # 中台传带时区的时间；库里存不带时区的 UTC
        at = at.astimezone(UTC).replace(tzinfo=None)
    minutes = round((at - now).total_seconds() / 60)
    if not rules.APPOINT_RANGE[0] <= minutes <= rules.APPOINT_RANGE[1]:
        raise FlowError(f"上门时间要在 {rules.APPOINT_RANGE[0]} 分钟以后、{rules.APPOINT_RANGE[1] // 1440} 天以内")
    o = fulfil.create_order(
        db,
        c.id,
        body.service,
        body.resident,
        body.address,
        "auto",
        now,
        actor=f"居民 {body.resident}（居民端）",
        hub_resident_id=body.resident_id,
        appointment_at=at,
    )
    db.commit()
    return resident_order(db, o, now)


@router.get("/orders")
def my_orders(resident_id: int, db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = db.scalars(
        select(ServiceOrder).where(ServiceOrder.hub_resident_id == resident_id).order_by(ServiceOrder.id.desc())
    )
    return {"items": [resident_order(db, o, now) for o in rows]}


@router.get("/orders/{no}")
def my_order(no: str, resident_id: int, db: Session = Depends(get_db)):
    run_tick(db)
    return resident_order(db, _mine(db, no, resident_id), utcnow())


class ActIn(BaseModel):
    resident_id: int
    reason: str = Field("", max_length=200)
    passed: bool = True
    stars: int = 0


@router.post("/orders/{no}/{act}")
def act(no: str, act: str, body: ActIn, db: Session = Depends(get_db)):
    if act not in RESIDENT_ACTS:
        raise HTTPException(404, "没有这个操作")
    run_tick(db)
    o = _mine(db, no, body.resident_id)
    now = utcnow()
    who = f"居民 {o.resident}（居民端）"
    if act == "cancel":
        fulfil.cancel(db, o, body.reason, who, now)
    elif act == "urge":
        fulfil.urge(db, o, who, now)
    elif act == "check":
        fulfil.check(db, o, body.passed, body.reason, now, actor=who)
    elif act == "rate":
        fulfil.rate(db, o, body.stars, body.reason, now, actor=who)
    else:
        if o.status not in RESIDENT_ACTS["complain"]:
            raise FlowError("师傅上门以后才能投诉；还没上门的可以催单或取消")
        fulfil.open_complaint(db, o, "resident", body.reason, now, channel="app", actor=who)
    db.commit()
    return resident_order(db, o, now)
