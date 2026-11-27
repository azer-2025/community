"""周边好店的钱（D-235，docs/rules/shop.md「线上支付」「对账」「结算」）：线上收款、对账、商户结算。

复用 A 的支付底座（services/payments，pay_order / pay_txn / pay_refund），不另建账本：一单一个支付单（biz=shop）。

- 收款：门店 pay_mode=online 时，下单同时建支付单（同一个事务）；渠道回调 on_paid 把订单记成已收款、paid_at 记上；
  回调 on_closed（超时没付）把订单取消。线下付的门店不建支付单，pay_status 一直是 none。
- 退款：商户取消、居民在接单前取消，付过钱的都原路全额退（走 payments.refund）。
- 对账：一家门店一天一张 ShopRecon，平台账 = 这天线上付过订单的实收，渠道流水 = 这些单的 pay_txn 合计；差 1 分就标差异。
- 结算：一家门店一个周期一张 ShopSettlement，算进来的订单是「线上付过、完成了、没进过别的结算单」的，
  按门店佣金（commission_bp）扣，剩下的打给商户。

金额一律用分；佣金按分算，四舍五入。
"""

from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.merchant import MerchantStore
from ..models.payments import PayOrder, PayTxn
from ..models.shop import ShopOrder, ShopRecon, ShopSettlement
from ..rules.shop import (
    COMMISSION_BP_DEFAULT,
    COMMISSION_BP_MAX,
    PAY_MODES,
    RECON_DIFF_FEN,
    SETTLE_CYCLES,
    SETTLE_HOLD_DAYS,
    SETTLE_MIN_FEN,
)
from ..timeutil import cn_today, utcnow
from . import payments

# ---- 门店的收款设置 ----


def commission_bp(store: MerchantStore) -> int:
    """这家门店抽多少佣金（万分之几）：门店上单独设了就用它，没设用默认值。"""
    return store.commission_bp if store.commission_bp is not None else COMMISSION_BP_DEFAULT


def commission_of(store: MerchantStore, base_fen: int) -> int:
    """按实收算佣金（分，四舍五入）。"""
    return round(base_fen * commission_bp(store) / 10_000)


def set_pay_mode(store: MerchantStore, mode: str) -> None:
    """商户开/关线上支付（店长在门店设置里点）。已经付过钱的单不受影响。"""
    if mode not in PAY_MODES:
        raise HTTPException(400, "没有这种收银方式")
    store.pay_mode = mode


def set_commission(store: MerchantStore, bp: int | None) -> None:
    """设门店佣金（万分之几）；None = 用默认值。只影响还没结算的，已出的结算单不动。"""
    if bp is not None and not 0 <= bp <= COMMISSION_BP_MAX:
        raise HTTPException(400, f"佣金要在 0～{COMMISSION_BP_MAX / 100:g}% 之间")
    store.commission_bp = bp


def set_settle_cycle(store: MerchantStore, cycle: str) -> None:
    """设结算周期（按天 / 按周 / 按月）。"""
    if cycle not in SETTLE_CYCLES:
        raise HTTPException(400, "没有这种结算周期")
    store.settle_cycle = cycle


# ---- 下单：建支付单 ----


def open_payment(db: Session, order: ShopOrder, store: MerchantStore, subject: str) -> PayOrder | None:
    """门店开了线上支付的单，下单时建支付单（和订单同一个事务）；线下付的门店返回 None。
    金额用订单实付（商品金额 − 券），服务端算好的，不信前端。"""
    if store.pay_mode != "online":
        order.pay_status = "none"
        return None
    amount = order.pay_fen
    if amount <= 0:
        raise HTTPException(400, "这一单用券抵完了，不用付钱")
    pay = payments.create(
        db, biz="shop", biz_id=order.id, subject=subject, amount_fen=amount, resident_id=order.resident_id
    )
    order.pay_status, order.pay_no = "unpaid", pay.no
    return pay


def _paid_order(db: Session, pay: PayOrder) -> ShopOrder | None:
    return db.get(ShopOrder, pay.biz_id)


@payments.on_paid("shop")
def _order_paid(db: Session, pay: PayOrder) -> None:
    """渠道回调「钱收到了」：订单记成已收款。和记账同一个事务，这里失败钱也不算记上（渠道会重试）。"""
    order = _paid_order(db, pay)
    if order is None:
        return
    order.pay_status, order.paid_fen, order.paid_at = "paid", pay.amount_fen, pay.paid_at or utcnow()


@payments.on_closed("shop")
def _order_closed(db: Session, pay: PayOrder) -> None:
    """支付单超时没付关掉了：订单跟着取消（没付钱，商户也不该备货）。"""
    order = _paid_order(db, pay)
    if order is None or order.status != "new" or order.pay_status != "unpaid":
        return
    order.status, order.cancelled_by, order.cancelled_at = "cancelled", "system", utcnow()
    order.cancel_reason = "超过付款时间没付，订单自动取消"
    order.pay_status = "none"


def is_paid(order: ShopOrder) -> bool:
    """线上钱收到没有：线下付的（none）当作不用线上收，返回 True（不挡接单）。"""
    return order.pay_status in ("none", "paid", "refunded")


def ensure_payable(db: Session, order: ShopOrder) -> None:
    """商户接单前、居民查单时：线上付的还没付、又过了期限，先把支付单关掉，订单跟着取消。"""
    if order.pay_status != "unpaid" or not order.pay_no:
        return
    pay = payments.by_no(db, order.pay_no)
    if pay is not None:
        payments.expire(db, pay)


# ---- 退款 ----


def refund_order(db: Session, order: ShopOrder, reason: str, by: str) -> int:
    """把这一单线上收的钱原路全额退给居民，返回退了多少分。没线上付过的返回 0。"""
    if order.pay_status != "paid" or not order.pay_no:
        return 0
    pay = payments.by_no(db, order.pay_no)
    if pay is None or pay.status not in ("paid", "refunded"):
        return 0
    left = pay.amount_fen - pay.refunded_fen
    if left <= 0:
        return 0
    payments.refund(db, pay, left, (reason or "订单取消")[:100], by)
    order.refunded_fen += left
    order.pay_status = "refunded"
    return left


# ---- 对账 ----


def _channel_fen(db: Session, store_id: int, day: date) -> int:
    """这天这家门店线上付过的单，渠道侧到账流水的合计。"""
    return (
        db.scalar(
            select(func.coalesce(func.sum(PayTxn.amount_fen), 0))
            .join(PayOrder, PayOrder.id == PayTxn.order_id)
            .join(ShopOrder, ShopOrder.id == PayOrder.biz_id)
            .where(
                PayOrder.biz == "shop",
                ShopOrder.store_id == store_id,
                ShopOrder.day == day,
            )
        )
        or 0
    )


def recon_day(db: Session, store: MerchantStore, day: date) -> ShopRecon:
    """重算一家门店一天的对账单（不提交）：平台账按这天线上付过的订单，渠道按这些单的 pay_txn 合计。"""
    orders_fen, n = db.execute(
        select(func.coalesce(func.sum(ShopOrder.paid_fen), 0), func.count()).where(
            ShopOrder.store_id == store.id,
            ShopOrder.day == day,
            ShopOrder.pay_status.in_(("paid", "refunded")),
        )
    ).one()
    channel_fen = _channel_fen(db, store.id, day)
    refund_fen = (
        db.scalar(
            select(func.coalesce(func.sum(ShopOrder.refunded_fen), 0)).where(
                ShopOrder.store_id == store.id,
                ShopOrder.day == day,
            )
        )
        or 0
    )
    row = db.scalar(select(ShopRecon).where(ShopRecon.store_id == store.id, ShopRecon.day == day))
    if row is None:
        row = ShopRecon(store_id=store.id, day=day)
        db.add(row)
    row.orders, row.orders_fen, row.channel_fen, row.refund_fen = n, orders_fen, channel_fen, refund_fen
    row.status = "ok" if abs(orders_fen - channel_fen) < RECON_DIFF_FEN else "diff"
    if row.status == "diff":
        gap = (orders_fen - channel_fen) / 100
        row.note = f"平台账 {orders_fen / 100:.2f} 元，渠道 {channel_fen / 100:.2f} 元，差 {gap:.2f} 元"
    else:
        row.note = ""
    db.flush()
    return row


def recon(db: Session, store: MerchantStore, day: date) -> ShopRecon:
    """看/刷新一天的核对单（提交）。"""
    row = recon_day(db, store, day)
    db.commit()
    return row


def recon_range(db: Session, store: MerchantStore, start: date, end: date) -> list[ShopRecon]:
    """一段时间的对账单，新的在前；线上收过款的日子就地算一遍再列。"""
    days = set(
        db.scalars(
            select(ShopOrder.day).where(
                ShopOrder.store_id == store.id,
                ShopOrder.day >= start,
                ShopOrder.day <= end,
                ShopOrder.pay_status.in_(("paid", "refunded")),
            )
        )
    )
    for d in sorted(days):
        recon_day(db, store, d)
    db.commit()
    return list(
        db.scalars(
            select(ShopRecon)
            .where(ShopRecon.store_id == store.id, ShopRecon.day >= start, ShopRecon.day <= end)
            .order_by(ShopRecon.day.desc())
        )
    )


def mark_checked(db: Session, row: ShopRecon, note: str) -> None:
    """商户点了「已核对」：记下来什么时候核的、差多少怎么处理的。有差异必须写一句。"""
    if row.status == "diff" and not note.strip():
        raise HTTPException(400, "有差异，写一下是查清楚了还是先挂着")
    row.checked_at, row.check_note = utcnow(), note[:200]
    db.commit()


# ---- 结算 ----


def period_of(cycle: str, day: date) -> tuple[str, date, date]:
    """按门店的结算周期，算出这一天属于哪个周期：(周期标识, 起, 止)。按周一到周日，按月自然月。"""
    if cycle == "week":
        start = day - timedelta(days=day.weekday())
        end = start + timedelta(days=6)
        return f"{start.isocalendar().year}-W{start.isocalendar().week:02d}", start, end
    if cycle == "month":
        start = day.replace(day=1)
        nxt = (start + timedelta(days=32)).replace(day=1)
        return f"{start:%Y-%m}", start, nxt - timedelta(days=1)
    return day.isoformat(), day, day


def _settle_no(db: Session, period: str) -> str:
    n = db.scalar(select(func.count()).select_from(ShopSettlement).where(ShopSettlement.period == period)) or 0
    tag = period.replace("-", "").replace("W", "")
    return f"JS-{tag}-{n + 1:03d}"


def build_settlement(db: Session, store: MerchantStore, day: date) -> ShopSettlement | None:
    """按门店周期算一张结算单（不提交）。没有该结的钱返回 None。
    已经在确认 / 打款 / 已打款的结算单锁定，不重算。"""
    period, start, end = period_of(store.settle_cycle, day)
    existing = db.scalar(
        select(ShopSettlement).where(ShopSettlement.store_id == store.id, ShopSettlement.period == period)
    )
    if existing is not None and existing.status != "calc":
        return existing
    hold_before = cn_today() - timedelta(days=SETTLE_HOLD_DAYS)
    orders = [
        o
        for o in db.scalars(
            select(ShopOrder).where(
                ShopOrder.store_id == store.id,
                ShopOrder.day >= start,
                ShopOrder.day <= end,
                ShopOrder.settlement_id.is_(None),
                ShopOrder.status == "done",
                ShopOrder.pay_status.in_(("paid", "refunded")),
            )
        )
        # 完成后压够天数才结，留给退款的时间
        if o.done_at is None or o.done_at.date() <= hold_before
    ]
    if not orders:
        return existing
    gross = sum(o.paid_fen for o in orders)
    refund = sum(o.refunded_fen for o in orders)
    base = gross - refund
    commission = commission_of(store, base)
    net = base - commission
    if net < SETTLE_MIN_FEN and existing is None:
        return None
    s = existing
    if s is None:
        s = ShopSettlement(
            no=_settle_no(db, period),
            merchant_id=store.merchant_id,
            store_id=store.id,
            period=period,
            start_day=start,
            end_day=end,
        )
        db.add(s)
        db.flush()
    s.orders = len(orders)
    s.gross_fen, s.refund_fen = gross, refund
    s.commission_fen, s.net_fen = commission, net
    for o in orders:
        o.settlement_id = s.id
    db.flush()
    return s


def run_settlements(db: Session, stores: list[MerchantStore], day: date | None = None) -> list[ShopSettlement]:
    """给这些门店按周期出结算单（只出线上支付的），提交。运营端、商户端手动刷新都走这个。"""
    day = day or cn_today()
    out = []
    for store in stores:
        if store.pay_mode != "online":
            continue
        s = build_settlement(db, store, day)
        if s is not None:
            out.append(s)
    db.commit()
    return out


def confirm(db: Session, s: ShopSettlement, note: str) -> None:
    """商户确认结算金额（有异议就在 note 里写，运营端打款前看）。"""
    if s.status != "calc":
        raise HTTPException(400, "这张结算单已经确认过了")
    s.status, s.note, s.confirmed_at = "confirmed", note[:200], utcnow()
    db.commit()


def pay(db: Session, s: ShopSettlement, ref: str) -> None:
    """打款后记回单号：结算单记已打款。"""
    if s.status not in ("confirmed", "paying"):
        raise HTTPException(400, "商户还没确认这张结算单")
    if not ref.strip():
        raise HTTPException(400, "填打款回单号 / 转账流水号")
    s.status, s.pay_ref, s.paid_at = "paid", ref[:64], utcnow()
    db.commit()


def void(db: Session, s: ShopSettlement, reason: str) -> None:
    """作废一张结算单（算错了、要重算）：把订单的结算归属放回去，能重新进下一张。"""
    if s.status == "paid":
        raise HTTPException(400, "已经打过款的不能作废")
    if not reason.strip():
        raise HTTPException(400, "写作废原因")
    s.status, s.note = "void", reason[:200]
    for o in db.scalars(select(ShopOrder).where(ShopOrder.settlement_id == s.id)):
        o.settlement_id = None
    db.commit()


def money_summary(db: Session, store_ids: list[int], start: date, end: date) -> dict:
    """商户端「钱袋子」用的一份数：这段时间线上收了、退了、待结、已结多少；没对上的有几天。"""
    paid_fen, orders, refund_fen = db.execute(
        select(
            func.coalesce(func.sum(ShopOrder.paid_fen), 0),
            func.count(),
            func.coalesce(func.sum(ShopOrder.refunded_fen), 0),
        ).where(
            ShopOrder.store_id.in_(store_ids),
            ShopOrder.day >= start,
            ShopOrder.day <= end,
            ShopOrder.pay_status.in_(("paid", "refunded")),
        )
    ).one()
    unsettled = (
        db.scalar(
            select(func.coalesce(func.sum(ShopOrder.paid_fen - ShopOrder.refunded_fen), 0)).where(
                ShopOrder.store_id.in_(store_ids),
                ShopOrder.settlement_id.is_(None),
                ShopOrder.status == "done",
            )
        )
        or 0
    )
    paid_out = (
        db.scalar(
            select(func.coalesce(func.sum(ShopSettlement.net_fen), 0)).where(
                ShopSettlement.store_id.in_(store_ids),
                ShopSettlement.status == "paid",
            )
        )
        or 0
    )
    diff_days = (
        db.scalar(
            select(func.count())
            .select_from(ShopRecon)
            .where(
                ShopRecon.store_id.in_(store_ids),
                ShopRecon.day >= start,
                ShopRecon.day <= end,
                ShopRecon.status == "diff",
            )
        )
        or 0
    )
    return {
        "paid_fen": paid_fen,
        "orders": orders,
        "refund_fen": refund_fen,
        "unsettled_fen": unsettled,
        "paid_out_fen": paid_out,
        "diff_days": diff_days,
    }
