"""开放接口：给中台调用（D-115）。居民端只连中台，中台校验居民身份后带着居民编号来这里查服务、下单、操作自己的订单。

只认服务令牌 OPERATOR_TOKEN，不认运营账号；居民身份由中台负责，这里按 resident_id（中台的居民编号）只给看、只给动他自己的单。
居民第一次来（打开生活助手、下单）在运营端开居民账户（D-212），会员折扣、营销券都按这个账户算。
"""

import hmac
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import booking, care, fulfil, growth, market, menu, pricing, qualify, rules
from ..config import OPEN_TOKEN
from ..db import get_db
from ..fulfil import FlowError, is_overdue
from ..models import (
    BizEvent,
    Community,
    Complaint,
    Coupon,
    OrderSplit,
    Promo,
    Provider,
    Resident,
    ServiceOrder,
    Ticket,
)
from ..timeutil import cn_date, cn_today, iso, utcnow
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
    ("paid_at", "已付款"),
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


@router.get("/menu")
def service_menu(app: str, community: str, db: Session = Depends(get_db)):
    """服务分发：这个端在这个小区的全部服务和开关（没配置过的算开着）。各端只显示 on 的服务入口。"""
    menu.check_app(app)
    c = _community(db, community)
    return {"app": app, "community": c.name, "items": menu.menu(db, c, app)}


@router.get("/catalog")
def catalog(community: str, resident_id: int | None = None, sort: str = "", db: Session = Depends(get_db)):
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
                "rating": max((p.rating for p in provs), default=None),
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
    return {"community": c.name, "categories": rules.CATEGORIES, "items": sort_items(items, sort)}


SORTS = {"": "推荐", "rating": "评分高的在前", "price_asc": "便宜的在前", "price_desc": "贵的在前"}


def sort_items(items: list[dict], sort: str) -> list[dict]:
    """比价排序（B5-40）：推荐 = 能下单的在前、评分高的在前；评分 = 按服务商近 90 天评分；价格按居民实付"""
    if sort not in SORTS:
        raise HTTPException(400, f"排序只能是：{'、'.join(k or '（空）' for k in SORTS)}")
    pay = lambda i: i["offer"]["pay"] if i["offer"] else i["price"]  # noqa: E731
    rated = lambda i: -(i["rating"] or 0)  # noqa: E731
    if sort == "price_asc":
        key = lambda i: (not i["available"], pay(i))  # noqa: E731
    elif sort == "price_desc":
        key = lambda i: (not i["available"], -pay(i))  # noqa: E731
    else:  # 推荐、评分：都先按评分（推荐在评分相同时保留目录顺序）
        key = lambda i: (not i["available"], rated(i))  # noqa: E731
    return sorted(items, key=key)


@router.get("/compare")
def compare(community: str, category: str, resident_id: int | None = None, db: Session = Depends(get_db)):
    """比价页（B3-38，按 D-115 改成「同类服务价目 + 服务商口碑对比」）：平台统一价，同一品类下各项服务的价格、时长、
    每小时折算价、这位居民能享受的优惠；能接这类单的服务商按评分排（B5-40）：评分、近 90 天完成单数、好评率、最近的评价。
    居民不挑服务商，下单后按规则派单，这里是让居民看清楚「会是谁来、口碑怎么样」。"""
    c = _community(db, community)
    if category not in rules.CATEGORIES:
        raise HTTPException(404, f"没有「{category}」这个品类")
    now = utcnow()
    r = _known(db, resident_id) if resident_id else None
    provs = booking._providers(db, c, category)
    services = []
    for name, (cat, _, minutes) in rules.SERVICES.items():
        if cat != category:
            continue
        price = pricing.price_of(db, "service", name, "price", now)
        offer = market.best_offer(db, r, category, price, now) if r and provs else None
        pay = round(price - offer["off"], 2) if offer and offer["off"] else price
        services.append(
            {
                "service": name,
                "price": price,
                "pay": pay,
                "offer": offer["note"] if offer and offer["off"] else None,
                "minutes": minutes,
                "per_hour": round(pay / minutes * 60, 1),
            }
        )
    since = now - timedelta(days=rules.RATING_DAYS)
    rows = []
    for p in provs:
        done = db.scalars(
            select(ServiceOrder).where(
                ServiceOrder.provider_id == p.id, ServiceOrder.status == "closed", ServiceOrder.closed_at >= since
            )
        ).all()
        rated = [o for o in done if o.rating]
        auto = rules.AUTO_ON_TIMEOUT["checked"]  # 72 小时没评系统默认好评的不算居民的评价
        written = (o for o in rated if o.comment and o.comment != auto)
        reviews = sorted(written, key=lambda o: o.closed_at, reverse=True)[:3]
        rows.append(
            {
                "name": p.short,
                "rating": p.rating,
                "orders": len(done),
                "good_rate": round(sum(o.rating >= 4 for o in rated) / len(rated) * 100) if rated else None,
                "busy": fulfil.open_orders(db, p.id) >= qualify.capacity(p, now),
                "trial": p.stage == "trial",
                "reviews": [
                    {
                        "stars": o.rating,
                        "text": o.comment,
                        "who": f"{o.resident[:1]}**",
                        "on": cn_date(o.closed_at).isoformat(),
                    }
                    for o in reviews
                ],
            }
        )
    rows.sort(key=lambda x: (-x["rating"], -x["orders"]))
    return {"community": c.name, "category": category, "services": services, "providers": rows}


@router.get("/slots")
def slots(community: str, service: str, day: date | None = None, db: Session = Depends(get_db)):
    """预约时段（B3-39）：某天每个整点还剩几个位；不带 day 给今天起 7 天每天还能不能约"""
    run_tick(db)
    c = _community(db, community)
    now = utcnow()
    if day:
        rows = booking.slots(db, c, service, day, now)
        return {"day": day.isoformat(), "slots": [{**x, "at": iso(x["at"])} for x in rows]}
    days = []
    for i in range(rules.APPOINT_RANGE[1] // 1440 + 1):
        d = cn_today() + timedelta(days=i)
        rows = booking.slots(db, c, service, d, now)
        days.append({"day": d.isoformat(), "open": sum(x["ok"] for x in rows)})
    return {"days": days}


class OrderIn(ResidentIn):
    service: str
    appointment_at: datetime
    pay_first: bool = False  # 居民端（中台）下单传 true：按时段约、先付款后派单（D-230）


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


def _step_at(o: ServiceOrder, field: str) -> datetime | None:
    if field == "paid_at":
        return o.pay.paid_at if o.pay else None
    return getattr(o, field)


def _pay_out(o: ServiceOrder, now: datetime) -> dict | None:
    """居民端先付款的单：付了多少、应退多少、中台退了多少；还能取消的给出「现在取消退多少」"""
    p = o.pay
    if p is None:
        return None
    quote = booking.refund_quote(o, now) if o.status in rules.CANCELLABLE else None
    return {
        "pay_no": p.pay_no,
        "to_pay": booking.to_pay(o),
        "paid": p.paid,
        "paid_at": iso(p.paid_at),
        "refund_due": p.refund_due,
        "refund_note": p.refund_note,
        "refunded": p.refunded,
        "refunded_at": iso(p.refunded_at),
        "cancel_refund": {"amount": quote[0], "note": quote[1]} if quote else None,
    }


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
        "steps": [
            {"text": text, "at": iso(_step_at(o, field))}
            for field, text in STEPS
            if field != "paid_at" or o.pay is not None  # 先付款的单才有「已付款」这一步
        ],
        "resident_status": rules.RESIDENT_STATUS[o.status],
        "pay_info": _pay_out(o, now),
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
        pay_first=body.pay_first,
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


class PaidIn(BaseModel):
    resident_id: int
    pay_no: str = Field(min_length=1, max_length=32)
    amount: float


@router.post("/orders/{no}/paid")
def paid(no: str, body: PaidIn, db: Session = Depends(get_db)):
    """中台收到居民的钱（支付回调里调）：记付款、派单。同一张支付单重复来只记一次（B3-40）"""
    o = _mine(db, no, body.resident_id)
    now = utcnow()
    booking.mark_paid(db, o, body.pay_no, body.amount, now)
    db.commit()
    return resident_order(db, o, now)


class RefundedIn(BaseModel):
    resident_id: int
    amount: float  # 中台已经原路退回的累计金额


@router.post("/orders/{no}/refunded")
def refunded(no: str, body: RefundedIn, db: Session = Depends(get_db)):
    """中台按 refund_due 退完款回报（B4-33）"""
    o = _mine(db, no, body.resident_id)
    now = utcnow()
    booking.mark_refunded(db, o, body.amount, now)
    db.commit()
    return resident_order(db, o, now)


# ---------------- 物业（中台物业后台）：看本小区的生活服务订单、处理转给物业的投诉（B4-36、B5-41） ----------------


def property_order(db: Session, o: ServiceOrder, now: datetime) -> dict:
    out = resident_order(db, o, now)
    out["resident"] = o.resident
    out["hub_resident_id"] = o.account.hub_id if o.account else None
    out["from_app"] = bool(o.account and o.account.hub_id)
    out["events"] = [
        {"at": iso(e.at), "actor": e.actor, "action": e.action, "note": e.note}
        for e in db.scalars(
            select(BizEvent).where(BizEvent.kind == "order", BizEvent.ref_id == o.id).order_by(BizEvent.at, BizEvent.id)
        )
    ]
    return out


@router.get("/property/orders")
def property_orders(community: str, status: str = "", app_only: bool = False, db: Session = Depends(get_db)):
    """本小区的服务单，最近的在前（最多 200 张）；status 按居民看到的状态筛（待付款 / 待接单 / …）"""
    run_tick(db)
    c = _community(db, community)
    now = utcnow()
    q = select(ServiceOrder).where(ServiceOrder.community_id == c.id).order_by(ServiceOrder.id.desc())
    if status:
        keys = [k for k, v in rules.RESIDENT_STATUS.items() if v == status]
        if not keys:
            raise HTTPException(400, f"没有「{status}」这个状态")
        q = q.where(ServiceOrder.status.in_(keys))
    if app_only:
        q = q.join(Resident, Resident.id == ServiceOrder.resident_id).where(Resident.hub_id.is_not(None))
    rows = db.scalars(q.limit(200)).all()
    counts = {}
    for st, n in db.execute(
        select(ServiceOrder.status, func.count()).where(ServiceOrder.community_id == c.id).group_by(ServiceOrder.status)
    ):
        label = rules.RESIDENT_STATUS[st]
        counts[label] = counts.get(label, 0) + n
    return {
        "statuses": list(dict.fromkeys(rules.RESIDENT_STATUS.values())),
        "counts": counts,
        "items": [{**resident_order(db, o, now), "resident": o.resident} for o in rows],
    }


@router.get("/property/orders/{no}")
def property_order_detail(no: str, community: str, db: Session = Depends(get_db)):
    c = _community(db, community)
    o = db.scalar(select(ServiceOrder).where(ServiceOrder.no == no, ServiceOrder.community_id == c.id))
    if not o:
        raise HTTPException(404, "本小区没有这个订单")
    return property_order(db, o, utcnow())


def ticket_out(db: Session, t: Ticket) -> dict:
    return {
        "id": t.id,
        "no": t.no,
        "type": t.type,
        "channel": rules.TICKET_CHANNELS[t.channel],
        "priority": rules.TICKET_PRIORITY[t.priority],
        "status": t.status,
        "status_text": rules.TICKET_STATUS[t.status],
        "target": t.target,
        "target_text": rules.TICKET_TARGETS.get(t.target or "", "待分派"),
        "resident": t.resident,
        "content": t.content,
        "order_no": t.order.no if t.order else None,
        "service": t.order.service if t.order else None,
        "result": t.result,
        "created_at": iso(t.created_at),
        "due_at": iso(t.due_at),
        "can_reply": t.status == "doing" and t.target == "property",
        "events": [
            {"at": iso(e.at), "actor": e.actor, "action": e.action, "note": e.note}
            for e in db.scalars(
                select(BizEvent)
                .where(BizEvent.kind == "ticket", BizEvent.ref_id == t.id)
                .order_by(BizEvent.at, BizEvent.id)
            )
        ],
    }


@router.get("/property/tickets")
def property_tickets(community: str, db: Session = Depends(get_db)):
    """本小区的投诉工单：转给物业的（物业要处理）在前，其次是生活服务订单的投诉（物业能看进度）"""
    run_tick(db)
    c = _community(db, community)
    rows = db.scalars(
        select(Ticket)
        .where(Ticket.community_id == c.id, (Ticket.target == "property") | Ticket.order_id.is_not(None))
        .order_by(Ticket.id.desc())
        .limit(200)
    ).all()
    items = [ticket_out(db, t) for t in rows]
    items.sort(key=lambda x: (not x["can_reply"], x["status"] == "closed"))
    return {"todo": sum(x["can_reply"] for x in items), "items": items}


class ReplyIn(BaseModel):
    community: str
    result: str = Field(min_length=1, max_length=500)
    staff: str = Field(min_length=1, max_length=40)


@router.post("/property/tickets/{tid}/reply")
def property_reply(tid: int, body: ReplyIn, db: Session = Depends(get_db)):
    c = _community(db, body.community)
    t = db.get(Ticket, tid)
    if not t or t.community_id != c.id:
        raise HTTPException(404, "本小区没有这张工单")
    care.property_reply(db, t, body.result, f"物业 {body.staff}（物业后台）", utcnow())
    db.commit()
    return ticket_out(db, t)


@router.get("/property/splits")
def property_splits(community: str, period: str = "", db: Session = Depends(get_db)):
    """本小区服务单的分润记录（B4-35）：每单服务商、物业、平台各得多少，只记录不结算"""
    c = _community(db, community)
    period = period or fulfil.current_period()
    rows = db.scalars(
        select(OrderSplit)
        .where(OrderSplit.community_id == c.id, OrderSplit.period == period)
        .order_by(OrderSplit.at.desc())
    ).all()
    return split_table(rows, period)


def split_table(rows: list[OrderSplit], period: str) -> dict:
    items = [
        {
            "order_no": s.order.no,
            "service": s.order.service,
            "provider": s.provider.short,
            "kind": s.kind,
            "kind_text": rules.SPLIT_KINDS[s.kind],
            "at": iso(s.at),
            "gross": s.gross,
            "pay": s.pay,
            "rate": s.rate,
            "provider_amount": s.provider_amount,
            "property_amount": s.property_amount,
            "platform_amount": s.platform_amount,
        }
        for s in rows
    ]
    keys = ("gross", "pay", "provider_amount", "property_amount", "platform_amount")
    total = {k: round(sum(x[k] for x in items), 2) for k in keys}
    return {"period": period, "count": len(items), "total": total, "items": items}


# 放在最后：/orders/{no}/{act} 会吃掉同样形状的 paid、refunded，FastAPI 按注册顺序匹配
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
