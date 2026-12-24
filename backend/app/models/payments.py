"""支付（A2-45～A2-47，D-117）：支付单、支付流水、退款流水，金额一律用分（整数）。

- 支付单（pay_order）：一笔要收的钱，挂在一条业务单上（biz + biz_id，如冲印单 print / 3）。金额由业务在服务端算好，
  前端传来的金额不认。状态：unpaid 待支付 / paid 已支付 / closed 已关闭 / review 付款待核对 / refunded 已全额退款。
- 支付流水（pay_txn）：渠道通知「钱收到了」一次记一条。渠道交易号唯一，同一笔通知重复来（回调重放）只记一次（A2-47）。
- 退款流水（pay_refund）：每次退款一条，支持部分退款；一笔支付单退款合计不超过实付金额。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class PayOrder(Base):
    __tablename__ = "pay_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(32), unique=True)  # 商户订单号，发给支付渠道
    biz: Mapped[str] = mapped_column(String(20))  # 业务类型：print 冲印……（rules/payments.py 的 BIZ）
    biz_id: Mapped[int] = mapped_column(Integer)
    subject: Mapped[str] = mapped_column(String(60))  # 付款时显示的商品名
    amount_fen: Mapped[int] = mapped_column(Integer)
    refunded_fen: Mapped[int] = mapped_column(Integer, default=0)
    channel: Mapped[str] = mapped_column(String(10))  # mock 模拟支付 / wechat 微信支付（A2-48）
    wechat_prepay_id: Mapped[str | None] = mapped_column(String(64))
    wechat_trade_type: Mapped[str | None] = mapped_column(String(16))
    wechat_payer_hash: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(10), default="unpaid", index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 付款的居民
    ledger_house_id: Mapped[int | None] = mapped_column(
        ForeignKey("house.id", name="fk_pay_order_ledger_house_id_house", ondelete="SET NULL")
    )
    ledger_house_group: Mapped[str | None] = mapped_column(String(10))  # 下单时的住户组
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime)  # 过了还没付就关闭
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    __table_args__ = (UniqueConstraint("biz", "biz_id", name="uq_pay_order_biz"),)


class PayTxn(Base):
    __tablename__ = "pay_txn"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("pay_order.id"), index=True)
    channel: Mapped[str] = mapped_column(String(10))
    channel_txn_id: Mapped[str] = mapped_column(String(64))  # 渠道交易号：重复通知靠它认出来
    amount_fen: Mapped[int] = mapped_column(Integer)
    raw: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 渠道通知原文（验签通过的）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    __table_args__ = (UniqueConstraint("channel", "channel_txn_id", name="uq_pay_txn_channel"),)


class PayRefund(Base):
    __tablename__ = "pay_refund"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("pay_order.id"), index=True)
    no: Mapped[str] = mapped_column(String(32), unique=True)  # 商户退款单号
    amount_fen: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(100))
    channel_refund_id: Mapped[str] = mapped_column(String(64), default="")
    by: Mapped[str] = mapped_column(String(40))  # 谁退的：staff:3 / system
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
