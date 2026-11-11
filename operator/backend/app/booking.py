"""居民端生活助手的预约、付款、退款、分润记录、服务商通知、评分（D-216，规则见 rules.py「居民端生活助手」一段）。

- 预约时段（B3-39）：按整点约，一个时段能接的单 = 覆盖这个小区的同品类服务商在手单上限之和 × SLOT_SHARE；
  一单按标准服务时长占住它跨过的每个时段（长单占好几个），约满的时段下不了单，不会超约。
- 付款（B3-40）：居民端下的单先是「待付款」，钱在中台的支付单里付；中台收到钱后调开放接口 paid，这里才派单。
  付款期限过了没付的（中台关单时会来取消，这里也按 UNPAID_KEEP_MINUTES 兜底）放掉时段。
- 退款（B4-33）：取消时按 refund_quote 算应退多少记在 OrderPay.refund_due，中台按它原路退款、再回报 refunded。
  付了款 2 小时没有服务商接单的自动取消、全额退款。
- 分润记录（B4-35）：完成一单、或接单后取消扣了误工费，记一行 OrderSplit。
- 服务商通知（B4-31）：派单、取消、催单、投诉给服务商发站内通知并记一条短信（只记录不真发）。
- 评分（B5-40）：居民每评一单，重算这家服务商近 90 天的平均分。
"""

from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import qualify, rules
from .fulfil import FlowError, current_period, log
from .models import Community, OrderPay, OrderSplit, Provider, ProviderNotice, ServiceOrder
from .timeutil import CN, cn_at, cn_date

# ---------------- 预约时段 ----------------


def _providers(db: Session, c: Community, category: str) -> list[Provider]:
    rows = db.scalars(select(Provider).where(Provider.category == category).order_by(Provider.id))
    return [p for p in rows if qualify.onboarded(p) and c.id in qualify.coverage(p)]


def slot_capacity(db: Session, c: Community, category: str, at: datetime) -> int:
    total = sum(qualify.capacity(p, at) for p in _providers(db, c, category) if not qualify.dispatch_block(p, at))
    return int(total * rules.SLOT_SHARE) if total else 0


def _slot_start(at: datetime) -> datetime:
    """at 所在整点时段的开始（UTC，北京时间整点）"""
    t = at + CN
    return t.replace(minute=0, second=0, microsecond=0) - CN


def _covered(at: datetime, minutes: int) -> list[datetime]:
    """从 at 开始、做 minutes 分钟，占住的整点时段"""
    start, end = _slot_start(at), at + timedelta(minutes=minutes)
    out = []
    while start < end:
        out.append(start)
        start += timedelta(minutes=rules.SLOT_MINUTES)
    return out


def _booked(db: Session, c: Community, category: str, start: datetime, end: datetime) -> list[ServiceOrder]:
    """[start, end) 前后可能和这段时间重叠的、还占着时段的单（取消的不占）"""
    longest = max(m for _, _, m in rules.SERVICES.values())
    return list(
        db.scalars(
            select(ServiceOrder).where(
                ServiceOrder.community_id == c.id,
                ServiceOrder.category == category,
                ServiceOrder.status != "cancelled",
                ServiceOrder.appointment_at < end,
                ServiceOrder.appointment_at >= start - timedelta(minutes=longest),
            )
        )
    )


def used(db: Session, c: Community, category: str, slot: datetime, orders: list[ServiceOrder] | None = None) -> int:
    end = slot + timedelta(minutes=rules.SLOT_MINUTES)
    rows = orders if orders is not None else _booked(db, c, category, slot, end)
    return sum(
        1 for o in rows if o.appointment_at < end and o.appointment_at + timedelta(minutes=_minutes(o.service)) > slot
    )


def _minutes(service: str) -> int:
    return rules.SERVICES[service][2]


def in_hours(at: datetime) -> bool:
    t = at + CN
    return t.minute == 0 and rules.SLOT_HOURS[0] <= t.hour <= rules.SLOT_HOURS[1]


def check_slot(db: Session, c: Community, service: str, at: datetime) -> None:
    """居民端下单：只能约整点、营业时间里、它占的每个时段都还有空位"""
    if not in_hours(at):
        raise FlowError(f"上门时间按整点约，{rules.SLOT_HOURS[0]}:00～{rules.SLOT_HOURS[1]}:00 之间")
    category = rules.SERVICES[service][0]
    cap = slot_capacity(db, c, category, at)
    for slot in _covered(at, _minutes(service)):
        if used(db, c, category, slot) >= cap:
            hm = f"{(slot + CN):%H:%M}"
            raise FlowError(f"{hm} 这个时段约满了，换个时间吧" if cap else f"现在没有能接{category}的服务商")


def slots(db: Session, c: Community, service: str, day: date, now: datetime) -> list[dict]:
    """某天（北京时间）每个整点：还剩几个位、能不能约。能不能约 = 在可约范围里（最早 30 分钟后、7 天内）且占的时段都有空。"""
    if service not in rules.SERVICES:
        raise FlowError("没有这个服务项目")
    category, _, minutes = rules.SERVICES[service]
    first = cn_at(day.year, day.month, day.day, rules.SLOT_HOURS[0])
    last = cn_at(day.year, day.month, day.day, rules.SLOT_HOURS[1]) + timedelta(minutes=minutes)
    orders = _booked(db, c, category, first, last)
    cap = slot_capacity(db, c, category, first)
    lo, hi = now + timedelta(minutes=rules.APPOINT_RANGE[0]), now + timedelta(minutes=rules.APPOINT_RANGE[1])
    out = []
    for h in range(rules.SLOT_HOURS[0], rules.SLOT_HOURS[1] + 1):
        at = cn_at(day.year, day.month, day.day, h)
        left = min(cap - used(db, c, category, s, orders) for s in _covered(at, minutes))
        out.append(
            {
                "at": at,
                "hour": h,
                "capacity": cap,
                "left": max(left, 0),
                "ok": lo <= at <= hi and left > 0,
                "reason": "" if lo <= at <= hi else ("太近了" if at < lo else "超过 7 天"),
            }
        )
    return out


# ---------------- 付款与退款 ----------------


def open_pay(db: Session, o: ServiceOrder) -> OrderPay:
    p = OrderPay(order_id=o.id)
    db.add(p)
    db.flush()
    db.refresh(o)
    return p


def to_pay(o: ServiceOrder) -> float:
    return round(o.amount - o.discount, 2)


def mark_paid(db: Session, o: ServiceOrder, pay_no: str, amount: float, at: datetime) -> None:
    """中台说钱收到了。同一张支付单重复来只记一次；金额对不上拒收（中台不会记这笔回调，等人工核对）。
    已经因为超时没付被放掉的单（居民在期限前打开了付款页、晚付了）：钱以渠道为准照收，单子不复活，记全额应退。"""
    from . import fulfil  # 派单在 fulfil，它也导入本模块

    p = o.pay
    if p is None:
        raise FlowError("这单不是居民端先付款的单")
    if p.paid_at:
        if p.pay_no != pay_no:
            raise FlowError("这单已经用另一张支付单付过了")
        return
    if abs(amount - to_pay(o)) > 0.001:
        raise FlowError(f"付款金额对不上：应付 ¥{to_pay(o):g}，中台收到 ¥{amount:g}")
    p.pay_no, p.paid, p.paid_at = pay_no, amount, at
    if o.status == "cancelled":
        p.refund_due, p.refund_note = amount, "订单已关闭后才付款，全额退回"
        log(db, "order", o.id, "中台支付", "付款（订单已关闭）", f"¥{amount:g}，全额退回", at)
        return
    if o.status != "unpaid":
        raise FlowError(f"这单现在是「{rules.ORDER_STATUS[o.status]}」，不是待付款")
    log(db, "order", o.id, "中台支付", "付款成功", f"¥{amount:g} · 支付单 {pay_no}", at)
    o.status = "created"
    o.deadline_at = at + timedelta(minutes=rules.STEP_LIMIT["created"])
    fulfil.auto_dispatch(db, o, at)


def refund_quote(o: ServiceOrder, at: datetime) -> tuple[float, str]:
    """现在取消能退多少（居民实付里）、为什么。还没付款的退 0。"""
    p = o.pay
    paid = p.paid if p and p.paid_at else 0.0
    if not paid:
        return 0.0, "还没付款"
    if o.status in ("created", "dispatched"):
        return paid, "服务商还没接单，全额退款"
    hours = (o.appointment_at - at).total_seconds() / 3600
    if hours >= rules.CANCEL_FREE_HOURS:
        return paid, f"离上门还有 {rules.CANCEL_FREE_HOURS} 小时以上，全额退款"
    back = round(paid * rules.CANCEL_LATE_REFUND, 2)
    return back, f"离上门不到 {rules.CANCEL_FREE_HOURS} 小时，退 {rules.CANCEL_LATE_REFUND * 100:g}%"


def on_cancel(db: Session, o: ServiceOrder, at: datetime, quote: tuple[float, str]) -> None:
    """取消时：记应退金额；扣了误工费的记一行分润；有服务商的通知它"""
    p = o.pay
    back, note = quote
    if p and p.paid_at:
        p.refund_due, p.refund_note = back, note
        fee = round(p.paid - back, 2)
        if fee > 0 and o.provider_id:
            record_split(db, o, "cancel_fee", gross=round(o.amount * (1 - rules.CANCEL_LATE_REFUND), 2), pay=fee, at=at)
    if o.provider_id:
        notify(db, o.provider, o, "cancel", "居民取消了订单", f"{o.service} · {o.no}：{o.cancel_reason}", at)


def mark_refunded(db: Session, o: ServiceOrder, amount: float, at: datetime) -> None:
    """中台回报已经退了多少（累计）。不能超过应退。"""
    p = o.pay
    if p is None or not p.paid_at:
        raise FlowError("这单没付款，没有退款")
    if amount > p.refund_due + 0.001:
        raise FlowError(f"退款超过应退金额 ¥{p.refund_due:g}")
    if amount > p.refunded:
        p.refunded, p.refunded_at = amount, at
        log(db, "order", o.id, "中台支付", "已退款", f"原路退回 ¥{amount:g}（{p.refund_note}）", at)


# ---------------- 分润记录 ----------------


def record_split(db: Session, o: ServiceOrder, kind: str, *, gross: float, pay: float, at: datetime) -> OrderSplit:
    period = current_period(at)
    rate = qualify.rate_for(o.provider, period) or rules.SHARE_RATE_DEFAULT
    prov = round(gross * rate, 2)
    prop = round(gross * rules.PROPERTY_RATE, 2)
    s = OrderSplit(
        order_id=o.id,
        provider_id=o.provider_id,
        community_id=o.community_id,
        kind=kind,
        period=period,
        gross=gross,
        pay=pay,
        rate=rate,
        provider_amount=prov,
        property_amount=prop,
        platform_amount=round(pay - prov - prop, 2),
        at=at,
    )
    db.add(s)
    return s


def backfill_splits(db: Session) -> int:
    """升级前已经完成的单补记分润（只补没有记录的）"""
    have = select(OrderSplit.order_id)
    rows = db.scalars(
        select(ServiceOrder).where(
            ServiceOrder.status == "closed", ServiceOrder.provider_id.is_not(None), ServiceOrder.id.not_in(have)
        )
    ).all()
    for o in rows:
        record_split(db, o, "order", gross=o.amount, pay=to_pay(o), at=o.closed_at)
    return len(rows)


# ---------------- 服务商通知 ----------------


def notify(db: Session, p: Provider, o: ServiceOrder | None, kind: str, title: str, body: str, at: datetime) -> None:
    db.add(
        ProviderNotice(
            provider_id=p.id,
            order_id=o.id if o else None,
            kind=kind,
            title=title,
            body=body,
            phone=p.phone,
            sms="logged" if p.phone else "none",
            at=at,
        )
    )


def notify_new(db: Session, o: ServiceOrder, at: datetime) -> None:
    when = f"{(o.appointment_at + CN):%m-%d %H:%M}"
    notify(db, o.provider, o, "new", "新订单待接单", f"{o.service} · {when} 上门 · {o.address}", at)


# ---------------- 评分 ----------------


def rerate(db: Session, p: Provider, at: datetime) -> None:
    """服务商评分 = 近 90 天居民打分平均，至少 RATING_MIN_ORDERS 单才更新"""
    since = at - timedelta(days=rules.RATING_DAYS)
    n, avg = db.execute(
        select(func.count(), func.avg(ServiceOrder.rating)).where(
            ServiceOrder.provider_id == p.id,
            ServiceOrder.rating.is_not(None),
            ServiceOrder.closed_at >= since,
            ServiceOrder.closed_at <= at,
        )
    ).one()
    if n >= rules.RATING_MIN_ORDERS:
        p.rating = round(float(avg), 1)


# ---------------- 到点处理 ----------------


def tick(db: Session, now: datetime) -> int:
    """待付款超时放掉时段；付了款 2 小时没人接单的自动取消、全额退款"""
    from . import fulfil

    n = 0
    stale = now - timedelta(minutes=rules.UNPAID_KEEP_MINUTES)
    for o in db.scalars(select(ServiceOrder).where(ServiceOrder.status == "unpaid", ServiceOrder.created_at < stale)):
        fulfil.cancel(
            db, o, "超时未付款，订单关闭", "系统", o.created_at + timedelta(minutes=rules.UNPAID_KEEP_MINUTES)
        )
        n += 1
    limit = timedelta(minutes=rules.UNACCEPTED_CANCEL_MINUTES)
    rows = db.scalars(
        select(ServiceOrder)
        .join(OrderPay, OrderPay.order_id == ServiceOrder.id)
        .where(
            ServiceOrder.status.in_(("created", "dispatched")),
            OrderPay.paid_at.is_not(None),
            OrderPay.paid_at < now - limit,
        )
    ).all()
    for o in rows:
        at = o.pay.paid_at + limit
        fulfil.cancel(db, o, f"付款后 {limit.seconds // 3600} 小时没有服务商接单，系统自动取消", "系统", at)
        n += 1
    return n


def cn_hour(at: datetime) -> str:
    return f"{cn_date(at):%m-%d} {(at + CN):%H:%M}"
