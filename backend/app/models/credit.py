"""商户 AI 积分（D-248）：账户 + 积分批次。

规格见 `docs/issues/B-credits-spec-for-A.md`（v3）。两条关键设计：

- **账户上没有 `balance`**：余额 = 未过期批次的 `remaining` 之和。一个余额分不清哪批快到期，
  过期和跨月退款都会算错（A 在 #235 指出的第二处）。
- **批次带有效期**：月赠当月末过期，运营赠送 12 个月；过期只清对应批次，别的批次不动。

预扣（`credit_hold`）和流水（`credit_ledger`）在后续迁移里加，这里只建账户和批次两张表。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MerchantCreditAccount(Base):
    """一个商户一个池，店员共用（A 第 2 条：不按员工重复发放）。"""

    __tablename__ = "merchant_credit_account"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), unique=True, index=True)
    month_grant: Mapped[int] = mapped_column(Integer, default=0)  # 本月赠送了多少（快照，便于审计）
    month_used: Mapped[int] = mapped_column(Integer, default=0)  # 本月用了多少（按自然月）
    granted_at: Mapped[datetime | None] = mapped_column(DateTime)  # 本月发放时间
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CreditBatch(Base):
    """一次发放的积分。过期、退款都只动这一批。"""

    __tablename__ = "credit_batch"
    __table_args__ = (
        # 月赠幂等：同一商户同一月份只发一次（A 第 2 条「当月有效、不累计」）
        UniqueConstraint("merchant_id", "kind", "period", name="uq_credit_batch_period"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))  # grant_month / grant_promo / adjust
    amount: Mapped[int] = mapped_column(Integer)
    remaining: Mapped[int] = mapped_column(Integer)
    period: Mapped[str | None] = mapped_column(String(7))  # YYYY-MM，月赠用；运营赠送为空
    granted_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    note: Mapped[str] = mapped_column(String(200), default="")
