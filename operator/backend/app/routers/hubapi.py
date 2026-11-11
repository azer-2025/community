"""开放接口：给中台调用（D-115）。居民端只连中台，中台校验居民身份后带着居民编号来这里查服务、下单、操作自己的订单。

只认服务令牌 OPERATOR_TOKEN，不认运营账号；居民身份由中台负责，这里按 resident_id（中台的居民编号）只给看、只给动他自己的单。
居民第一次来（打开生活助手、下单）在运营端开居民账户（D-212），会员折扣、营销券都按这个账户算。
"""

import hmac
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import fulfil, growth, market, pricing, qualify, rules
from ..config import OPEN_TOKEN
from ..db import get_db
from ..fulfil import FlowError, is_overdue
from ..models import Community, Complaint, Coupon, Promo, Provider, Resident, ServiceOrder
from ..timeutil import cn_date, iso, utcnow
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


class ResidentIn(BaseModel):
    """中台给的居民身份：中台的居民编号、称呼、打了码的手机号、房屋；出生年份只有登记了老人档案的才有"""

    community: str
    resident_id: int
    resident: str = Field(min_length=1, max_length=40)
    phone: str = Field("", max_length=20)
    address: str = Field("", max_length=60)
    birth_year: int | None = None


def _account(db: Session, body: ResidentIn, now: datetime) -> Resident:
    c = _community(db, body.community)
    return growth.link_hub(db, c, body.resident_id, body.resident, body.phone, body.address, body.birth_year, now)


def _known(db: Session, resident_id: int) -> Resident | None:
    return db.scalar(select(Resident).where(Resident.hub_id == resident_id))


def _face(p: Promo) -> str:
    """券面上的大字"""
    if p.kind == "cut":
        return f"¥{p.cut:g}"
    if p.kind == "discount":
        return f"{p.rate * 10:g}折"
    return "金卡"


def benefits(db: Session, r: Resident, now: datetime) -> dict:
    """居民自己的会员权益和券：今天有效的会员期，推给他还没领的券、领了还能用的券（活动还在进行）"""
    on = cn_date(now)
    cards = []
    for m in market.segments(db, r.id, on):
        lv = rules.MEMBER_LEVELS[m.level]
        cards.append(
            {
                "level": m.level,
                "name": market.seg_name(m),
                "discount": lv["discount"],
                "categories": lv["categories"],
                "end_on": m.end_on.isoformat(),
            }
        )
    coupons = []
    rows = db.scalars(
        select(Coupon)
        .join(Promo)
        .where(Coupon.resident_id == r.id, Coupon.status.in_(("issued", "claimed")), Promo.status == "redeem")
        .order_by(Coupon.id.desc())
    )
    for c in rows:
        p = c.promo
        if c.status == "claimed" and (p.kind == "trial" or not c.expire_at or c.expire_at <= now):
            continue  # 体验卡领了就是会员卡；过期的不列
        coupons.append(
            {
                "id": c.id,
                "status": c.status,
                "name": p.name,
                "kind": p.kind,
                "kind_text": rules.PROMO_KINDS[p.kind],
                "face": _face(p),
                "rule": market.promo_rule(p),
                "until": iso(c.expire_at) if c.status == "claimed" else p.end_on.isoformat(),
            }
        )
    lv = market.level_of(db, r.id, on)
    return {
        "account": r.no,
        "level": lv,
        "level_name": rules.MEMBER_LEVELS[lv]["name"],
        "cards": cards,
        "coupons": coupons,
    }


@router.post("/residents")
def visit(body: ResidentIn, db: Session = Depends(get_db)):
    """居民打开生活助手：第一次来开居民账户，之后更新称呼、房屋、年龄，记一次打开；返回他的会员权益和券"""
    run_tick(db)
    now = utcnow()
    r = _account(db, body, now)
    db.commit()
    return benefits(db, r, now)


@router.get("/catalog")
def catalog(community: str, resident_id: int | None = None, db: Session = Depends(get_db)):
    """这个小区居民能下的服务：单价按此刻生效的价目；有入驻上线、覆盖这个小区的服务商才算开通（和下单时的拦截同一个口径）。
    带 resident_id 时，开通的服务给出这位居民下单能享受的优惠（会员折扣和券取省得多的，和下单时同一个算法）。"""
    c = _community(db, community)
    now = utcnow()
    r = _known(db, resident_id) if resident_id else None
    by_cat: dict[str, list[Provider]] = {}
    for p in db.scalars(select(Provider).order_by(Provider.id)):
        if qualify.onboarded(p) and c.id in qualify.coverage(p):
            by_cat.setdefault(p.category, []).append(p)
    items = []
    for name, (category, _, minutes) in rules.SERVICES.items():
        provs = by_cat.get(category, [])
        price = pricing.price_of(db, "service", name, "price", now)
        offer = market.best_offer(db, r, category, price, now) if r and provs else None
        items.append(
            {
                "service": name,
                "category": category,
                "price": price,
                "unit": "次",
                "minutes": minutes,
                "available": bool(provs),
                "providers": [{"name": p.short, "rating": p.rating} for p in provs],
                "offer": (
                    {
                        "off": offer["off"],
                        "note": offer["note"],
                        # 服务卡上的短说法：用券写券名，会员写「金卡会员 9 折」
                        "label": offer["coupon"].promo.name if offer["by"] == "coupon" else offer["note"],
                        "pay": round(price - offer["off"], 2),
                    }
                    if offer and offer["off"]
                    else None
                ),
            }
        )
    return {"community": c.name, "categories": rules.CATEGORIES, "items": items}


class OrderIn(ResidentIn):
    service: str
    appointment_at: datetime


def _mine_q(resident_id: int):
    return (
        select(ServiceOrder)
        .join(Resident, Resident.id == ServiceOrder.resident_id)
        .where(Resident.hub_id == resident_id)
    )


def _mine(db: Session, no: str, resident_id: int) -> ServiceOrder:
    o = db.scalar(_mine_q(resident_id).where(ServiceOrder.no == no))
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
        "discount": o.discount,
        "discount_note": o.discount_note,
        "pay": round(o.amount - o.discount, 2),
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
    now = utcnow()
    at = body.appointment_at
    if at.tzinfo:  # 中台传带时区的时间；库里存不带时区的 UTC
        at = at.astimezone(UTC).replace(tzinfo=None)
    minutes = round((at - now).total_seconds() / 60)
    if not rules.APPOINT_RANGE[0] <= minutes <= rules.APPOINT_RANGE[1]:
        raise FlowError(f"上门时间要在 {rules.APPOINT_RANGE[0]} 分钟以后、{rules.APPOINT_RANGE[1] // 1440} 天以内")
    r = _account(db, body, now)
    o = fulfil.create_order(
        db,
        r.community_id,
        body.service,
        body.resident,
        body.address,
        "auto",
        now,
        actor=f"居民 {body.resident}（居民端）",
        appointment_at=at,
        resident_id=r.id,
    )
    db.commit()
    return resident_order(db, o, now)


@router.get("/orders")
def my_orders(resident_id: int, db: Session = Depends(get_db)):
    run_tick(db)
    now = utcnow()
    rows = db.scalars(_mine_q(resident_id).order_by(ServiceOrder.id.desc()))
    return {"items": [resident_order(db, o, now) for o in rows]}


@router.get("/orders/{no}")
def my_order(no: str, resident_id: int, db: Session = Depends(get_db)):
    run_tick(db)
    return resident_order(db, _mine(db, no, resident_id), utcnow())


class ClaimIn(BaseModel):
    resident_id: int


@router.post("/coupons/{cid}/claim")
def claim(cid: int, body: ClaimIn, db: Session = Depends(get_db)):
    """居民领推给自己的券；金卡体验卡领了直接开通。返回领完之后的会员权益和券"""
    run_tick(db)
    r = _known(db, body.resident_id)
    c = db.get(Coupon, cid)
    if not r or not c or c.resident_id != r.id:
        raise HTTPException(404, "没有这张券")
    now = utcnow()
    market.claim(db, c, now, actor=f"居民 {r.name}（居民端）")
    db.commit()
    return benefits(db, r, now)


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
