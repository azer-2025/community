"""支付（A2-45～A2-47，D-117，docs/rules/payments.md）：下单、渠道回调（验签、幂等）、查询、退款。

业务怎么接：
1. 业务在服务端算好金额，调 `create()` 建支付单（挂在自己的业务单上：biz + biz_id），把 `prepay()` 的结果给前端；
2. 模拟支付直接确认；居民 App 通过独立预下单接口取微信 OpenSDK 调起参数；
3. 渠道回调 `POST /api/payments/notify/<渠道>` → `notify()` 验签、记流水、改状态，再调业务登记的 `on_paid` 处理函数
   （和记账在同一个事务里：业务没处理成功，这笔钱也不算记上，渠道会重试回调）；
4. 前端轮询 `GET /api/payments/{no}` 看付好没有。

模拟支付只在开发模式启用。微信 APP 支付目前只接平台自营的实物冲印。
"""

import hashlib
import hmac
import json
import logging
import secrets
from collections.abc import Callable
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..config import DEV_MODE, PAYMENT_CHANNEL, SECRET_KEY
from ..models.payments import PayOrder, PayRefund, PayTxn
from ..rules.payments import BIZ, CHANNELS, PAY_WITHIN
from ..timeutil import cn_today, utcnow
from . import jobs
from .wechat_pay import BadNotice, Notice, WechatPay

log = logging.getLogger(__name__)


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


def channel_of(name: str) -> MockChannel | WechatPay:
    if name not in CHANNELS:
        raise HTTPException(404, "没有这个支付渠道")
    if name == "wechat":
        return WechatPay.configured()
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
    channel = "wechat" if biz == "print" and config.WECHAT_PAY_PRINT_ENABLED else PAYMENT_CHANNEL
    if channel == "wechat" and (biz != "print" or not config.WECHAT_PAY_PRINT_ENABLED):
        raise HTTPException(503, "当前业务尚未开通微信支付")
    channel_of(channel)
    now = utcnow()
    order = PayOrder(
        no=_new_no("P"),
        biz=biz,
        biz_id=biz_id,
        subject=subject[:60],
        amount_fen=amount_fen,
        channel=channel,
        resident_id=resident_id,
        created_at=now,
        expires_at=now + PAY_WITHIN,
    )
    db.add(order)
    db.flush()
    return order


def prepay(order: PayOrder) -> dict:
    """下单和查询返回渠道信息；只有实际点击付款才向微信预下单。"""
    channel = channel_of(order.channel)
    return channel.display_prepay(order) if isinstance(channel, WechatPay) else channel.prepay(order)


def by_no(db: Session, no: str) -> PayOrder | None:
    return db.scalars(select(PayOrder).where(PayOrder.no == no)).first()


def _lock_order(db: Session, no: str) -> PayOrder | None:
    return db.scalar(
        select(PayOrder).where(PayOrder.no == no).with_for_update().execution_options(populate_existing=True)
    )


def app_prepay(db: Session, order: PayOrder) -> dict:
    if order.channel != "wechat" or order.biz != "print":
        raise HTTPException(400, "这张单不能使用微信 APP 支付")
    order = _lock_order(db, order.no)
    if order.status != "unpaid" or utcnow() + timedelta(minutes=1) >= order.expires_at:
        raise HTTPException(409, "订单已支付或即将超时，请查看订单状态")
    channel = channel_of(order.channel)
    if not order.wechat_prepay_id:
        order.wechat_prepay_id = channel.create_prepay_id(order)
    params = channel.app_params(order.wechat_prepay_id)
    db.commit()
    return params


def refresh_app_payment(db: Session, order: PayOrder) -> PayOrder:
    if order.channel != "wechat" or order.status != "unpaid":
        return expire(db, order)
    order = _lock_order(db, order.no)
    if order.status == "unpaid":
        channel = channel_of(order.channel)
        state, notice = channel.query(order.no)
        if notice:
            _record_payment(db, order, notice)
        elif state == "CLOSED":
            _mark_closed(db, order)
        elif utcnow() >= order.expires_at:
            _close_wechat(db, order, channel)
    db.commit()
    return order


def _mark_closed(db: Session, order: PayOrder) -> None:
    order.status, order.closed_at = "closed", utcnow()
    handler = _on_closed.get(order.biz)
    if handler:
        handler(db, order)


def _close_wechat(db: Session, order: PayOrder, channel: WechatPay) -> None:
    if channel.close(order.no):
        _mark_closed(db, order)
    else:
        # A customer may pay while the close request is in flight.
        _, notice = channel.query(order.no)
        if notice:
            _record_payment(db, order, notice)


def expire(db: Session, order: PayOrder) -> PayOrder:
    """过期支付单关闭后，取消对应的业务单。"""
    if order.status == "unpaid" and utcnow() >= order.expires_at:
        order = _lock_order(db, order.no)
        if order.status == "unpaid":
            if order.channel == "wechat":
                _close_wechat(db, order, channel_of(order.channel))
            else:
                _mark_closed(db, order)
        db.commit()
    return order


@jobs.every("payments.wechat_expire", minutes=5)
def expire_wechat_orders(db: Session, now: datetime) -> int:
    """定时处理超时的微信冲印支付单，已付款的按微信查单结果记账。"""
    numbers = list(
        db.scalars(
            select(PayOrder.no)
            .where(PayOrder.channel == "wechat", PayOrder.status == "unpaid", PayOrder.expires_at <= now)
            .order_by(PayOrder.expires_at)
            .limit(30)
        )
    )
    done = 0
    for no in numbers:
        order = _lock_order(db, no)
        if order is None or order.status != "unpaid":
            db.rollback()
            continue
        try:
            _close_wechat(db, order, channel_of("wechat"))
            done += order.status != "unpaid"
            db.commit()
        except (HTTPException, BadNotice):
            db.rollback()
            log.warning("Could not reconcile an expired WeChat order: order=%s", no)
    return done


def close(db: Session, order: PayOrder) -> None:
    """业务取消了还没付的单（不提交）。"""
    if order.status == "unpaid":
        if order.channel == "wechat":
            raise HTTPException(409, "微信冲印订单请通过支付流程关闭")
        order.status, order.closed_at = "closed", utcnow()


# ---- 回调：验签、幂等、记账 ----


def notify(db: Session, channel: str, body: bytes, headers: dict[str, str]) -> PayOrder:
    """渠道回调。验签不过、订单不存在、金额对不上抛 BadNotice；同一笔交易重复来只记一次。"""
    notice = channel_of(channel).verify(body, headers)
    order = _lock_order(db, notice.order_no)
    if order is None or order.channel != channel:
        raise BadNotice("没有这张支付单")
    _record_payment(db, order, notice)
    db.commit()
    return order


def _record_payment(db: Session, order: PayOrder, notice: Notice) -> None:
    if notice.order_no != order.no:
        raise BadNotice("渠道返回的订单号不匹配")
    if notice.amount_fen != order.amount_fen:
        raise BadNotice("金额对不上，请人工核对")
    seen = db.scalar(select(PayTxn).where(PayTxn.channel == order.channel, PayTxn.channel_txn_id == notice.txn_id))
    if seen is not None:
        if seen.order_id != order.id:
            raise BadNotice("渠道交易号已用于另一张支付单")
        return
    if order.status in ("paid", "refunded", "review"):
        raise BadNotice("这张支付单已经用另一笔交易付过了")
    late = order.channel == "wechat" and order.status == "closed"
    db.add(
        PayTxn(
            order_id=order.id,
            channel=order.channel,
            channel_txn_id=notice.txn_id,
            amount_fen=notice.amount_fen,
            raw={**notice.raw, "review_required": True} if late else notice.raw,
        )
    )
    if late:
        order.status, order.paid_at = "review", utcnow()
        log.error("Payment received after closure, manual reconciliation required: order=%s", order.no)
        return
    order.status, order.paid_at, order.closed_at = "paid", utcnow(), None
    handler = _on_paid.get(order.biz)
    if handler:
        handler(db, order)


def mock_pay(db: Session, order: PayOrder) -> PayOrder:
    """模拟收银台点了「确认支付」：模拟渠道签一条回调，交给 notify()，和真实回调同一条路。"""
    if order.channel != "mock":
        raise HTTPException(400, "这张单不是模拟支付")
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
    if order.channel == "wechat":
        raise HTTPException(409, "微信冲印单退款请由运营人员在商户平台处理并核对")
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
