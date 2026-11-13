"""家庭账本（D-131，docs/rules/ledger.md）：按户共享的收支流水、拍小票的识别草稿、每月的节省建议。

- 户 = 同一套房 + 同一住户组（D-109，services/household.py），house_id + house_group 两列定一本账。
- 流水（ledger_entry）：一笔收入或支出，金额用分，spent_on 是北京日期；导入的带交易单号，同一户同一单号只记一次。
- 拍小票（ledger_receipt）：识别结果只是草稿，居民核对后记一笔，entry_id 指向记下的那笔；照片认完就删。
- 节省建议（ledger_advice）：一户一个月一条，大模型生成，重新生成就覆盖。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class LedgerEntry(Base):
    __tablename__ = "ledger_entry"
    __table_args__ = (Index("ix_ledger_entry_home", "house_id", "house_group", "spent_on"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))  # owner / tenant（household.GROUP_NAMES）
    kind: Mapped[str] = mapped_column(String(10))  # rules.KINDS
    amount_fen: Mapped[int] = mapped_column(Integer)
    category: Mapped[str] = mapped_column(String(20))  # rules.CATEGORIES
    merchant: Mapped[str] = mapped_column(String(40), default="")
    note: Mapped[str] = mapped_column(String(60), default="")
    spent_on: Mapped[date] = mapped_column(Date)  # 北京日期
    source: Mapped[str] = mapped_column(String(10), default="manual")  # rules.SOURCES
    trade_no: Mapped[str] = mapped_column(String(64), default="")  # 导入账单的交易单号，去重用
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class LedgerReceipt(Base):
    __tablename__ = "ledger_receipt"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    house_group: Mapped[str] = mapped_column(String(10))
    scanned_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    result: Mapped[dict] = mapped_column(JSON)  # 识别结果，格式见 services/ledger.py 的 Receipt
    cost_yuan: Mapped[float] = mapped_column(Float, default=0)
    entry_id: Mapped[int | None] = mapped_column(ForeignKey("ledger_entry.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class LedgerAdvice(Base):
    __tablename__ = "ledger_advice"
    __table_args__ = (UniqueConstraint("house_id", "house_group", "month", name="uq_ledger_advice_month"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    month: Mapped[str] = mapped_column(String(7))  # 2026-11
    tips: Mapped[list[dict]] = mapped_column(JSON, default=list)  # [{title, detail}]
    entries: Mapped[int] = mapped_column(Integer, default=0)  # 生成时本月有几笔
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
