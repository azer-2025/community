"""支付（A2-45～A2-47，D-117，docs/rules/payments.md）：下单、渠道回调（验签、幂等）、查询、退款。

业务怎么接：
1. 业务在服务端算好金额，调 `create()` 建支付单（挂在自己的业务单上：biz + biz_id），把 `prepay()` 的结果给前端；
2. 模拟支付直接确认；居民网页通过微信 JSAPI/H5、居民 App 通过微信 App 支付；
3. 渠道回调 `POST /api/payments/notify/<渠道>` → `notify()` 验签、记流水、改状态，再调业务登记的 `on_paid` 处理函数
   （和记账在同一个事务里：业务没处理成功，这笔钱也不算记上，渠道会重试回调）；
4. 前端轮询 `GET /api/payments/{no}` 看付好没有。

模拟支付只在开发模式启用。`PAYMENT_CHANNEL=wechat` 时所有业务走微信支付；冲印还可以用独立的
`WECHAT_PAY_PRINT_ENABLED` 开关（其他业务仍按 PAYMENT_CHANNEL 走）。
"""

import hashlib
import hmac
import ipaddress
import json
import logging
import secrets
from collections.abc import Callable, Mapping
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import config
from ..config import DEV_MODE, SECRET_KEY
from ..models.houses import Resident
from ..models.payments import PayOrder, PayRefund, PayTxn
from ..rules.payments import BIZ, CHANNELS, PAY_WITHIN
from ..timeutil import cn_today, utcnow
from . import household, jobs, ledger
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

    def verify(self, body: bytes, headers: Mapping[str, str]) -> Notice:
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


def wechat_enabled_for(biz: str) -> bool:
    """微信支付对这个业务是否开放：全局 wechat，或冲印独立开关。"""
    return config.PAYMENT_CHANNEL == "wechat" or (biz == "print" and config.WECHAT_PAY_PRINT_ENABLED)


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
    channel = "wechat" if biz == "print" and config.WECHAT_PAY_PRINT_ENABLED else config.PAYMENT_CHANNEL
    if channel == "wechat" and not wechat_enabled_for(biz):
        raise HTTPException(503, "当前业务尚未开通微信支付")
    channel_of(channel)
    # 缴费单本身已固定房屋和住户组，继续由缴费回调入账。
    payer = db.get(Resident, resident_id) if biz != "bills" else None
    now = utcnow()
    order = PayOrder(
        no=_new_no("P"),
        biz=biz,
        biz_id=biz_id,
        subject=subject[:60],
        amount_fen=amount_fen,
        channel=channel,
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
    """下单和查询返回渠道信息；只有实际点击付款才向微信预下单。"""
    if order.channel == "wechat":
        return {"channel": "wechat"}
    return channel_of(order.channel).prepay(order)


def by_no(db: Session, no: str) -> PayOrder | None:
    return db.scalars(select(PayOrder).where(PayOrder.no == no)).first()


def _lock_order(db: Session, no: str) -> PayOrder | None:
    return db.scalar(
        select(PayOrder).where(PayOrder.no == no).with_for_update().execution_options(populate_existing=True)
    )


def _checkout_order(db: Session, no: str, trade_type: str) -> PayOrder:
    order = _lock_order(db, no)
    if order is None or order.status != "unpaid" or utcnow() + timedelta(minutes=1) >= order.expires_at:
        raise HTTPException(409, "订单已支付或即将超时，请查看订单状态")
    allowed = {None, trade_type}
    if trade_type == "MWEB":
        allowed.add("NATIVE")
    if order.wechat_trade_type not in allowed:
        entry = {
            "JSAPI": "微信内",
            "MWEB": "手机浏览器",
            "NATIVE": "扫码支付",
            "APP": "居民 App",
        }.get(order.wechat_trade_type, "其他入口")
        raise HTTPException(409, f"这笔订单已从{entry}发起支付，请回到原入口继续付款")
    return order


def _public_payer_ip(client_ip: str) -> str:
    try:
        address = ipaddress.ip_address(client_ip)
    except ValueError:
        raise HTTPException(400, "无法识别付款设备的公网 IP") from None
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    if not address.is_global or address.is_multicast or "%" in client_ip:
        raise HTTPException(400, "无法识别付款设备的公网 IP")
    return str(address)


def wechat_checkout(
    db: Session, order: PayOrder, *, mode: str, code: str | None, state: str | None, client_ip: str
) -> dict:
    if order.channel != "wechat":
        raise HTTPException(400, "这张单不能使用微信支付")
    if not wechat_enabled_for(order.biz):
        raise HTTPException(503, "微信支付暂未开放")
    channel = WechatPay.configured()
    if not channel.appid:
        raise HTTPException(503, "公众号网页支付尚未配置")
    no = order.no
    trade_type = "JSAPI" if mode == "jsapi" else "MWEB"
    order = _checkout_order(db, no, trade_type)
    if mode == "jsapi" and code is None:
        url, challenge = channel.authorize(order)
        return {"kind": "authorize", "url": url, "state": challenge}

    openid = payer_hash = payer_ip = None
    if mode == "jsapi":
        openid, payer_hash = channel.payer(order, state, code)
        if order.wechat_payer_hash not in (None, payer_hash):
            raise HTTPException(409, "请使用首次发起支付的微信账号")
    else:
        payer_ip = _public_payer_ip(client_ip)

    if order.wechat_trade_type is None:
        # Persist the channel and payer before the provider can accept an order.
        order.wechat_trade_type = trade_type
        order.wechat_payer_hash = payer_hash
        db.commit()
        order = _checkout_order(db, no, trade_type)

    if mode == "h5":
        if order.wechat_trade_type == "NATIVE":
            code_url, qr_svg = channel.native_checkout(order)
            db.commit()
            return {"kind": "native", "code_url": code_url, "qr_svg": qr_svg}
        try:
            url = channel.h5_checkout(order, payer_ip)
            db.commit()
            return {"kind": "h5", "url": url}
        except HTTPException:
            code_url, qr_svg = channel.native_checkout(order)
            order.wechat_trade_type = "NATIVE"
            db.commit()
            return {"kind": "native", "code_url": code_url, "qr_svg": qr_svg}
    if not order.wechat_prepay_id:
        order.wechat_prepay_id = channel.jsapi_prepay_id(order, openid)
    params = channel.jsapi_params(order.wechat_prepay_id)
    db.commit()
    return {"kind": "jsapi", "params": params}


def app_prepay(db: Session, order: PayOrder) -> dict:
    if order.channel != "wechat":
        raise HTTPException(400, "这张单不能使用微信 App 支付")
    if not wechat_enabled_for(order.biz):
        raise HTTPException(503, "微信支付暂未开放")
    channel = WechatPay.configured()
    order = _checkout_order(db, order.no, "APP")
    if order.wechat_trade_type is None:
        order.wechat_trade_type = "APP"
        db.commit()
        order = _checkout_order(db, order.no, "APP")
    if not order.wechat_prepay_id:
        order.wechat_prepay_id = channel.app_prepay_id(order)
    params = channel.app_params(order.wechat_prepay_id)
    db.commit()
    return params


def refresh_wechat_payment(db: Session, order: PayOrder) -> PayOrder:
    if order.channel != "wechat" or order.status != "unpaid":
        return expire(db, order)
    order = _lock_order(db, order.no)
    if order.status == "unpaid":
        channel = channel_of(order.channel)
        state, notice = channel.query(order.no, order.wechat_trade_type or "")
        if notice:
            _record_payment(db, order, notice)
        elif state == "CLOSED":
            _mark_closed(db, order)
        elif utcnow() >= order.expires_at:
            _close_wechat(db, order, channel)
    db.commit()
    return order


def _mark_closed(db: Session, order: PayOrder) -> bool:
    if not _claim_closed(db, order):
        return False
    handler = _on_closed.get(order.biz)
    if handler:
        handler(db, order)
    return True


def _close_wechat(db: Session, order: PayOrder, channel: WechatPay) -> None:
    if channel.close(order.no):
        _mark_closed(db, order)
    else:
        # A customer may pay while the close request is in flight.
        _, notice = channel.query(order.no, order.wechat_trade_type or "")
        if notice:
            _record_payment(db, order, notice)


def expire(db: Session, order: PayOrder) -> PayOrder:
    """过期支付单关闭后，取消对应的业务单。"""
    if order.status == "unpaid" and utcnow() >= order.expires_at:
        if order.channel == "wechat":
            locked = _lock_order(db, order.no)
            if locked is not None and locked.status == "unpaid":
                order = locked
                _close_wechat(db, order, channel_of(order.channel))
        elif close(db, order):
            handler = _on_closed.get(order.biz)
            if handler:
                handler(db, order)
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


def _claim_closed(db: Session, order: PayOrder) -> bool:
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


def close(db: Session, order: PayOrder) -> bool:
    """业务取消未支付单；微信单先向渠道查单 / 关单，钱已经到账就按支付成功处理。
    返回 False 表示支付单已经不在待支付状态（可能刚好被居民付掉），业务方不要再取消。"""
    if order.channel == "wechat" and order.status == "unpaid":
        locked = _lock_order(db, order.no)
        if locked is None or locked.status != "unpaid":
            return False
        _close_wechat(db, locked, channel_of(locked.channel))
        db.commit()
        return locked.status != "unpaid"
    return _claim_closed(db, order)


# ---- 回调：验签、幂等、记账 ----


def _seen_txn(db: Session, order: PayOrder, notice: Notice) -> bool:
    seen = db.scalar(select(PayTxn).where(PayTxn.channel == order.channel, PayTxn.channel_txn_id == notice.txn_id))
    if seen is not None and seen.order_id != order.id:
        raise BadNotice("这笔渠道交易已经关联到另一张支付单")
    return seen is not None


def notify(db: Session, channel: str, body: bytes, headers: Mapping[str, str]) -> PayOrder:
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
    expected = order.wechat_trade_type
    actual = notice.raw.get("trade_type")
    if order.channel == "wechat" and (
        expected is None or (actual != expected and not (expected == "MWEB" and actual == "NATIVE"))
    ):
        raise BadNotice("微信支付入口不匹配")
    if _seen_txn(db, order, notice):
        db.refresh(order)
        return
    late = order.channel == "wechat" and order.status == "closed"
    statuses = ("closed",) if late else ("unpaid", "closed")
    target = (
        {"status": "review", "paid_at": utcnow()}
        if late
        else {"status": "paid", "paid_at": utcnow(), "closed_at": None}
    )
    # 先争取唯一的状态流转，再写渠道流水、账本和业务数据。
    claimed = db.scalar(
        update(PayOrder)
        .where(PayOrder.id == order.id, PayOrder.status.in_(statuses))
        .values(**target)
        .returning(PayOrder.id)
    )
    if claimed is None:
        if _seen_txn(db, order, notice):
            db.refresh(order)
            return
        raise BadNotice("这张支付单已经用另一笔交易付过了")
    db.add(
        PayTxn(
            order_id=order.id,
            channel=order.channel,
            channel_txn_id=notice.txn_id,
            amount_fen=notice.amount_fen,
            raw={**notice.raw, "review_required": True} if late else notice.raw,
        )
    )
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if _seen_txn(db, order, notice):
            return
        raise
    db.refresh(order)
    if late:
        log.error("Payment received after closure, manual reconciliation required: order=%s", order.no)
        return
    ledger.record_purchase(db, order)
    db.flush()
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
    # 微信退款用「订单 + 累计退款目标」生成稳定的 out_refund_no：网络超时重试时复用同一个号，
    # 微信按同一退款单幂等处理，避免一次超时变成两笔退款。
    refund_no = (
        f"R{order.no[-18:]}{order.refunded_fen + amount_fen:010d}" if order.channel == "wechat" else _new_no("R")
    )
    item = PayRefund(order_id=order.id, no=refund_no, amount_fen=amount_fen, reason=reason[:100], by=by)
    item.channel_refund_id = channel_of(order.channel).refund(order, item)
    db.add(item)
    order.refunded_fen += amount_fen
    if order.refunded_fen == order.amount_fen:
        order.status = "refunded"
    db.commit()
    return item
