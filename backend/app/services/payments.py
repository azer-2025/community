"""支付（A2-45～A2-47，D-117，docs/rules/payments.md）：下单、渠道回调（验签、幂等）、查询、退款。

业务怎么接：
1. 业务在服务端算好金额，调 `create()` 建支付单（挂在自己的业务单上：biz + biz_id），把 `prepay()` 的结果给前端；
2. 前端按渠道去付钱（模拟支付：调 `POST /api/payments/{no}/mock-pay`；微信：JSAPI 调起，A2-48）；
3. 渠道回调 `POST /api/payments/notify/<渠道>` → `notify()` 验签、记流水、改状态，再调业务登记的 `on_paid` 处理函数
   （和记账在同一个事务里：业务没处理成功，这笔钱也不算记上，渠道会重试回调）；
4. 前端轮询 `GET /api/payments/{no}` 看付好没有。

一个渠道一个类，都有 `prepay`（给前端的付款参数）、`verify`（回调验签，取出订单号、渠道交易号、金额）、
`refund`（原路退款）。一期只有模拟支付 MockChannel，只在 DEV_MODE=1 时能用；微信支付商户号下来后加 WechatChannel（A2-48）。
"""

import hashlib
import hmac
import json
import secrets
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import DEV_MODE, PAYMENT_CHANNEL, SECRET_KEY
from ..models.houses import Resident
from ..models.payments import PayOrder, PayRefund, PayTxn
from ..rules.payments import BIZ, CHANNELS, PAY_WITHIN
from ..timeutil import cn_today, utcnow
from . import household, ledger


class BadNotice(ValueError):
    """回调验签不过、内容不对：不记账，返回 400。"""


@dataclass(frozen=True)
class Notice:
    order_no: str
    txn_id: str
    amount_fen: int
    raw: dict


class MockChannel:
    """模拟支付：不经过任何真实渠道。居民在模拟收银台点确认，中台自己签一条回调，再走和真实回调完全一样的验签、记账。"""

    name = "mock"

    @staticmethod
    def _key() -> bytes:
        return hmac.new(SECRET_KEY.encode(), b"payments-mock", hashlib.sha256).digest()

    def sign(self, body: bytes) -> str:
        return hmac.new(self._key(), body, hashlib.sha256).hexdigest()

    def prepay(self, order: PayOrder) -> dict:
        return {"channel": self.name, "mock_pay": f"/api/payments/{order.no}/mock-pay"}

    def paid_notice(self, order: PayOrder) -> tuple[bytes, dict[str, str]]:
        """模拟渠道发来的「钱收到了」：一条带签名的回调。"""
        body = json.dumps(
            {"order_no": order.no, "txn_id": f"MOCK{secrets.token_hex(8).upper()}", "amount_fen": order.amount_fen}
        ).encode()
        return body, {"x-mock-signature": self.sign(body)}

    def verify(self, body: bytes, headers: dict[str, str]) -> Notice:
        if not hmac.compare_digest(headers.get("x-mock-signature", ""), self.sign(body)):
            raise BadNotice("签名不对")
        try:
            data = json.loads(body)
            return Notice(str(data["order_no"]), str(data["txn_id"]), int(data["amount_fen"]), data)
        except (ValueError, KeyError, TypeError) as e:
            raise BadNotice("回调内容看不懂") from e

    def refund(self, order: PayOrder, refund: PayRefund) -> str:
        return f"MOCKR{secrets.token_hex(8).upper()}"


CHANNEL_IMPLS = {"mock": MockChannel()}


def channel_of(name: str) -> MockChannel:
    if name not in CHANNELS:
        raise HTTPException(404, "没有这个支付渠道")
    impl = CHANNEL_IMPLS.get(name)
    if impl is None or (name == "mock" and not DEV_MODE):
        raise HTTPException(503, f"「{CHANNELS[name]}」还没开通")
    return impl


# ---- 业务登记：付好了以后做什么 ----

PaidHandler = Callable[[Session, PayOrder], None]
_on_paid: dict[str, PaidHandler] = {}
_on_closed: dict[str, PaidHandler] = {}


def on_paid(biz: str) -> Callable[[PaidHandler], PaidHandler]:
    """业务登记「钱收到了」的处理（和记账同一个事务）：`@payments.on_paid("print")`。"""
    if biz not in BIZ:
        raise ValueError(f"业务类型 {biz} 没写进 rules/payments.py 的 BIZ")

    def register(fn: PaidHandler) -> PaidHandler:
        _on_paid[biz] = fn
        return fn

    return register


def on_closed(biz: str) -> Callable[[PaidHandler], PaidHandler]:
    """业务登记「支付单超时关闭」的处理：业务单跟着取消。"""

    def register(fn: PaidHandler) -> PaidHandler:
        _on_closed[biz] = fn
        return fn

    return register


# ---- 下单、查询 ----


def _new_no(prefix: str) -> str:
    return f"{prefix}{cn_today():%Y%m%d}{secrets.token_hex(6).upper()}"


def create(db: Session, *, biz: str, biz_id: int, subject: str, amount_fen: int, resident_id: int) -> PayOrder:
    """建一张待支付的支付单（不提交，和业务单同一个事务）。金额由业务在服务端算好。"""
    if biz not in BIZ:
        raise ValueError(f"业务类型 {biz} 没写进 rules/payments.py 的 BIZ")
    if amount_fen <= 0:
        raise ValueError("金额要大于 0 分")
    channel_of(PAYMENT_CHANNEL)  # 渠道没开通就别建单
    # 缴费单本身已固定房屋和住户组，继续由缴费回调入账。
    payer = db.get(Resident, resident_id) if biz != "bills" else None
    now = utcnow()
    order = PayOrder(
        no=_new_no("P"),
        biz=biz,
        biz_id=biz_id,
        subject=subject[:60],
        amount_fen=amount_fen,
        channel=PAYMENT_CHANNEL,
        resident_id=resident_id,
        ledger_house_id=payer.house_id if payer else None,
        ledger_house_group=household.group_of(payer) if payer else None,
        created_at=now,
        expires_at=now + PAY_WITHIN,
    )
    db.add(order)
    db.flush()
    return order


def prepay(order: PayOrder) -> dict:
    """给前端的付款参数：模拟支付是确认地址，微信是 JSAPI 调起参数（A2-48）。"""
    return channel_of(order.channel).prepay(order)


def by_no(db: Session, no: str) -> PayOrder | None:
    return db.scalars(select(PayOrder).where(PayOrder.no == no)).first()


def expire(db: Session, order: PayOrder) -> PayOrder:
    """过了付款期限还没付的关掉，业务单跟着取消。查询、付款前都先调一次（一期没有定时任务，A4-25 后改成定时扫）。"""
    if utcnow() >= order.expires_at and close(db, order):
        handler = _on_closed.get(order.biz)
        if handler:
            handler(db, order)
        db.commit()
    return order


def close(db: Session, order: PayOrder) -> bool:
    """只关闭仍待付的支付单，避免查询或取消覆盖同时到达的支付确认。"""
    if order.status != "unpaid":
        return False
    claimed = db.scalar(
        update(PayOrder)
        .where(PayOrder.id == order.id, PayOrder.status == "unpaid")
        .values(status="closed", closed_at=utcnow())
        .returning(PayOrder.id)
    )
    db.refresh(order)
    return claimed is not None


# ---- 回调：验签、幂等、记账 ----


def _seen_txn(db: Session, order: PayOrder, notice: Notice) -> bool:
    seen = db.scalar(select(PayTxn).where(PayTxn.channel == order.channel, PayTxn.channel_txn_id == notice.txn_id))
    if seen is not None and seen.order_id != order.id:
        raise BadNotice("这笔渠道交易已经关联到另一张支付单")
    return seen is not None


def notify(db: Session, channel: str, body: bytes, headers: dict[str, str]) -> PayOrder:
    """渠道回调。验签不过、订单不存在、金额对不上抛 BadNotice；同一笔交易重复来只记一次。"""
    notice = channel_of(channel).verify(body, headers)
    order = by_no(db, notice.order_no)
    if order is None or order.channel != channel:
        raise BadNotice("没有这张支付单")
    if notice.amount_fen != order.amount_fen:
        raise BadNotice(f"金额对不上：回调 {notice.amount_fen} 分，支付单 {order.amount_fen} 分")
    if _seen_txn(db, order, notice):
        db.refresh(order)
        return order
    # 先争取唯一的支付状态流转，再写渠道流水与业务数据。并发通知只能有一笔进入业务处理。
    claimed = db.scalar(
        update(PayOrder)
        .where(PayOrder.id == order.id, PayOrder.status.in_(("unpaid", "closed")))
        .values(status="paid", paid_at=utcnow(), closed_at=None)
        .returning(PayOrder.id)
    )
    if claimed is None:
        if _seen_txn(db, order, notice):
            db.refresh(order)
            return order
        raise BadNotice("这张支付单已经用另一笔交易付过了")
    db.add(
        PayTxn(
            order_id=order.id,
            channel=channel,
            channel_txn_id=notice.txn_id,
            amount_fen=notice.amount_fen,
            raw=notice.raw,
        )
    )
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if _seen_txn(db, order, notice):
            return order
        raise
    db.refresh(order)
    ledger.record_purchase(db, order)
    db.flush()
    handler = _on_paid.get(order.biz)
    if handler:
        handler(db, order)
    db.commit()
    return order


def mock_pay(db: Session, order: PayOrder) -> PayOrder:
    """模拟收银台点了「确认支付」：模拟渠道签一条回调，交给 notify()，和真实回调同一条路。"""
    expire(db, order)
    if order.status != "unpaid":
        raise HTTPException(409, "这笔已经付过了" if order.status == "paid" else "订单已关闭，请重新下单")
    mock = channel_of(order.channel)
    if not isinstance(mock, MockChannel):
        raise HTTPException(400, "这张单不是模拟支付")
    body, headers = mock.paid_notice(order)
    return notify(db, order.channel, body, headers)


# ---- 退款 ----


def refund(db: Session, order: PayOrder, amount_fen: int, reason: str, by: str) -> PayRefund:
    """原路退款，支持部分退款；退款合计不超过实付金额。"""
    _lock_refund(db, order)
    return _refund_locked(db, order, amount_fen, reason, by)


def refund_to(db: Session, order: PayOrder, total_fen: int, reason: str, by: str) -> PayRefund | None:
    """补退到业务确认的累计金额，重试时仅处理剩余差额。"""
    _lock_refund(db, order)
    remaining = total_fen - order.refunded_fen
    return _refund_locked(db, order, remaining, reason, by) if remaining > 0 else None


def _lock_refund(db: Session, order: PayOrder) -> None:
    # 先锁定支付单，再按数据库里最新的累计金额计算差额。
    db.execute(update(PayOrder).where(PayOrder.id == order.id).values(refunded_fen=PayOrder.refunded_fen))
    db.refresh(order)


def _refund_locked(db: Session, order: PayOrder, amount_fen: int, reason: str, by: str) -> PayRefund:
    if order.status not in ("paid", "refunded"):
        raise HTTPException(409, "这张单没付款，不能退")
    left = order.amount_fen - order.refunded_fen
    if not 0 < amount_fen <= left:
        raise HTTPException(400, f"退款金额要在 1～{left} 分之间")
    item = PayRefund(order_id=order.id, no=_new_no("R"), amount_fen=amount_fen, reason=reason[:100], by=by)
    item.channel_refund_id = channel_of(order.channel).refund(order, item)
    db.add(item)
    order.refunded_fen += amount_fen
    if order.refunded_fen == order.amount_fen:
        order.status = "refunded"
    db.commit()
    return item
