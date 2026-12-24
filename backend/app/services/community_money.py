"""社区闲置 / 达人预约的钱：平台代收、原路退款，不做自动打款。

复用 A 的支付底座（services/payments，pay_order / pay_txn / pay_refund），一单一张支付单：

- 下单：标价大于 0 时建支付单（biz=community_item / community_talent），金额用订单里的价格快照；
- 确认：卖家同意 / 达人接单前必须已付款，免费订单和历史未收款订单（pay_status=none）不受影响；
- 超时：支付单 30 分钟关闭，闲置订单取消、达人预约过期，物品 / 档期释放；
- 取消：成交 / 服务完成前，已付的原路全额退；没付的直接关支付单；本期不结算创作者收入。
"""

import logging
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models.community import (
    CommunityItem,
    CommunityRentOrder,
    CommunityTalentOrder,
    CommunityTalentSlot,
)
from ..models.payments import PayOrder
from ..serial.payments import order_out
from ..timeutil import utcnow
from . import jobs, payments

log = logging.getLogger(__name__)


def open_payment(
    db: Session, *, biz: str, order_id: int, title: str, amount_fen: int, resident_id: int
) -> PayOrder | None:
    """下单时建支付单；免费订单不建。金额由服务端按订单快照传入。"""
    if amount_fen <= 0:
        return None
    return payments.create(
        db,
        biz=biz,
        biz_id=order_id,
        subject=title[:60],
        amount_fen=amount_fen,
        resident_id=resident_id,
    )


def payment_info(db: Session, order: CommunityRentOrder | CommunityTalentOrder) -> dict:
    """居民点「去付款」时取收银台；已经付了 / 超时关了返回 need_pay=false。"""
    ensure_payable(db, order)
    if order.pay_status != "unpaid" or not order.pay_no:
        return {"need_pay": False, "pay_status": order.pay_status, "payment": None}
    pay = payments.by_no(db, order.pay_no)
    if pay is None:
        return {"need_pay": False, "pay_status": order.pay_status, "payment": None}
    return {
        "need_pay": True,
        "pay_status": order.pay_status,
        "payment": {**order_out(pay), "prepay": payments.prepay(pay)},
    }


def ensure_payable(db: Session, order: CommunityRentOrder | CommunityTalentOrder) -> None:
    """过期的线上支付单先关掉；对应的业务单由支付回调同步取消 / 过期。"""
    if order.pay_status != "unpaid" or not order.pay_no:
        return
    pay = payments.by_no(db, order.pay_no)
    if pay is not None:
        payments.expire(db, pay)
        db.refresh(order)


def refund_order(
    db: Session,
    order: CommunityRentOrder | CommunityTalentOrder,
    reason: str,
    by: str,
) -> int:
    """把这单已付的钱原路全额退给居民；没付过返回 0。退款失败会抛错，调用方不要继续取消。"""
    if order.pay_status != "paid":
        return 0
    if not order.pay_no:
        raise HTTPException(409, "找不到这单的支付记录，暂时不能取消，请联系物业核对")
    pay = payments.by_no(db, order.pay_no)
    if pay is None:
        raise HTTPException(409, "找不到这单的支付记录，暂时不能取消，请联系物业核对")
    if pay.status == "refunded":
        order.pay_status, order.refunded_fen = "refunded", pay.refunded_fen
        return 0
    if pay.status != "paid":
        raise HTTPException(409, "这单的支付状态异常，暂时不能取消，请刷新后再试")
    refund = payments.refund_to(db, pay, pay.amount_fen, reason or "订单取消", by)
    order.pay_status = "refunded"
    order.refunded_fen = pay.refunded_fen
    return refund.amount_fen if refund is not None else 0


def settle_for_cancel(
    db: Session,
    order: CommunityRentOrder | CommunityTalentOrder,
    *,
    reason: str,
    by: str,
) -> None:
    """取消 / 拒绝 / 过期前处理钱：没付的关支付单，付过的先原路全额退。
    微信单会先查单 / 关单；如果钱刚好到了，就按已付退款，防止单子取消后钱还挂着。
    """
    if order.pay_status in ("none", "refunded"):
        return
    pay: PayOrder | None = None
    if order.pay_status == "unpaid" and order.pay_no:
        pay = payments.by_no(db, order.pay_no)
        if pay is not None and pay.status == "unpaid":
            payments.close(db, pay)
            db.refresh(pay)
            db.refresh(order)
    if order.pay_status == "paid" or (pay is not None and pay.status == "paid"):
        if order.pay_status != "paid" and pay is not None:
            order.pay_status, order.paid_fen, order.paid_at = "paid", pay.amount_fen, pay.paid_at
        refund_order(db, order, reason, by)
    elif pay is not None and pay.status == "refunded":
        order.pay_status, order.refunded_fen = "refunded", pay.refunded_fen
    elif pay is not None and pay.status not in ("closed",):
        raise HTTPException(409, "支付状态刚刚变了，请刷新后再操作")
    else:
        order.pay_status = "none"


def _item_order(db: Session, pay: PayOrder) -> CommunityRentOrder | None:
    return db.get(CommunityRentOrder, pay.biz_id)


def _talent_order(db: Session, pay: PayOrder) -> CommunityTalentOrder | None:
    return db.get(CommunityTalentOrder, pay.biz_id)


@payments.on_paid("community_item")
def _item_paid(db: Session, pay: PayOrder) -> None:
    order = _item_order(db, pay)
    if order is None or order.pay_status != "unpaid":
        return
    order.pay_status, order.paid_fen, order.paid_at = "paid", pay.amount_fen, pay.paid_at or utcnow()


@payments.on_paid("community_talent")
def _talent_paid(db: Session, pay: PayOrder) -> None:
    order = _talent_order(db, pay)
    if order is None or order.pay_status != "unpaid":
        return
    order.pay_status, order.paid_fen, order.paid_at = "paid", pay.amount_fen, pay.paid_at or utcnow()


@payments.on_closed("community_item")
def _item_closed(db: Session, pay: PayOrder) -> None:
    """超时没付：闲置订单取消，物品回到在售。"""
    order = _item_order(db, pay)
    if order is None or order.pay_status != "unpaid":
        return
    item = db.get(CommunityItem, order.item_id)
    if item is not None and item.status in ("requested", "agreed"):
        item.status = "available"
    if order.status in ("requested", "agreed"):
        order.status = "cancelled"
    order.pay_status = "none"


@payments.on_closed("community_talent")
def _talent_closed(db: Session, pay: PayOrder) -> None:
    """超时没付：预约过期，档期放回可约。"""
    order = _talent_order(db, pay)
    if order is None or order.pay_status != "unpaid":
        return
    if order.status == "requested":
        order.status = "expired"
        db.execute(
            update(CommunityTalentSlot)
            .where(CommunityTalentSlot.id == order.slot_id, CommunityTalentSlot.state == "held")
            .values(state="free", held_at=None)
        )
    order.pay_status = "none"


@jobs.every("community.item_expire", minutes=5)
def expire_unpaid_items(db: Session, now: datetime) -> int:
    """兜底处理超时未付的闲置支付（微信回调 job 也会处理，重复执行是幂等的）。"""
    rows = list(
        db.scalars(
            select(CommunityRentOrder)
            .join(PayOrder, PayOrder.no == CommunityRentOrder.pay_no)
            .where(
                CommunityRentOrder.pay_status == "unpaid",
                PayOrder.biz == "community_item",
                PayOrder.status == "unpaid",
                PayOrder.expires_at <= now,
            )
            .order_by(CommunityRentOrder.id)
            .limit(100)
        )
    )
    done = 0
    for order in rows:
        before = order.pay_status
        try:
            ensure_payable(db, order)
        except Exception:  # noqa: BLE001 - 单个支付单异常不影响其余订单，下一轮重试
            db.rollback()
            log.warning("闲置支付超时处理失败：order=%s", order.id)
            continue
        if before == "unpaid" and order.pay_status != "unpaid":
            done += 1
    return done
