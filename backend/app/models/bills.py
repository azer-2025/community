"""物业缴费（A2-58、A2-59，D-107、D-130）：账单挂房屋；物业 Excel 每期导入一次，导入记录留着查对不上的行。

- 账单（bill）：一套房 × 一种费用 × 一个计费周期（起止月）一笔，金额用分。`counter_paid_fen` 是导入时物业前台已经收了的钱，
  收齐了就是前台已缴；居民线上缴（A3-52）和财务「标记已缴」以后也记在这里。
- 导入记录（bill_import）：谁、什么时候、哪个文件，各类行数，以及没导入的行和原因。
- 缴费单（bill_payment）：居民勾几笔待缴账单合并缴一次（A3-52，D-137），挂一张支付单（payments biz=bills）；
  付好了出电子收据（A3-53），收据号 receipt_no。每笔账单缴了多少记在缴费明细（bill_payment_item）。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import House


class BillImport(Base):
    __tablename__ = "bill_import"
    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str] = mapped_column(String(200))
    digest: Mapped[str] = mapped_column(String(64))  # 文件指纹
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"))
    total: Mapped[int] = mapped_column(Integer)  # 表里的数据行
    added: Mapped[int] = mapped_column(Integer)  # 新账单
    updated: Mapped[int] = mapped_column(Integer)  # 已有的待缴账单改了金额、到期日或变成前台已缴
    skipped: Mapped[int] = mapped_column(Integer)  # 和系统里一样，或已缴不改
    failed: Mapped[int] = mapped_column(Integer)  # 有错没导入
    problems: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)  # 没导入的行：line、house、reasons
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Bill(Base):
    __tablename__ = "bill"
    __table_args__ = (UniqueConstraint("house_id", "fee_type", "period_start", "period_end", name="uq_bill_period"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    fee_type: Mapped[str] = mapped_column(String(20))  # rules/bills.py 的 FEE_TYPES
    period_start: Mapped[date] = mapped_column(Date)  # 计费起月的 1 号
    period_end: Mapped[date] = mapped_column(Date)  # 计费止月的 1 号；只有一个月时和起月一样
    amount_fen: Mapped[int] = mapped_column(Integer)  # 应收
    counter_paid_fen: Mapped[int] = mapped_column(Integer, default=0)  # 导入时物业前台已收
    due_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="unpaid", index=True)  # rules/bills.py 的 BILL_STATUS
    paid_via: Mapped[str | None] = mapped_column(String(10))  # rules/bills.py 的 PAID_VIA
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    calc: Mapped[str] = mapped_column(String(200), default="")  # 怎么算的，如「89.6㎡ × 1.80 元/㎡·月 × 3 个月」
    import_id: Mapped[int | None] = mapped_column(ForeignKey("bill_import.id"))  # 最后一次被哪次导入写入
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    house: Mapped[House] = relationship()

    @property
    def due_fen(self) -> int:
        """还要缴多少。"""
        return 0 if self.status == "paid" else self.amount_fen - self.counter_paid_fen


class BillPayment(Base):
    __tablename__ = "bill_payment"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 谁缴的
    house_group: Mapped[str | None] = mapped_column(String(10))  # 下单时的账本归属，旧单可能为空
    payer: Mapped[str] = mapped_column(String(40))  # 缴的时候叫什么，收据上写
    amount_fen: Mapped[int] = mapped_column(Integer)  # 中台按每笔「应收 − 前台已收」加起来
    status: Mapped[str] = mapped_column(String(10), default="unpaid", index=True)  # rules/bills.py 的 PAYMENT_STATUS
    pay_no: Mapped[str] = mapped_column(String(32), default="")  # 支付单号（pay_order.no）
    receipt_no: Mapped[str | None] = mapped_column(String(32), unique=True)  # 付好了才有
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    house: Mapped[House] = relationship()
    items: Mapped[list["BillPaymentItem"]] = relationship(order_by="BillPaymentItem.id", cascade="all, delete-orphan")


class BillPaymentItem(Base):
    __tablename__ = "bill_payment_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    payment_id: Mapped[int] = mapped_column(ForeignKey("bill_payment.id"), index=True)
    bill_id: Mapped[int] = mapped_column(ForeignKey("bill.id"), index=True)
    amount_fen: Mapped[int] = mapped_column(Integer)  # 下单时这笔要缴的钱
    applied: Mapped[bool] = mapped_column(Boolean, default=False)  # 付好后记上了已缴；没记上的留给财务对账
    bill: Mapped[Bill] = relationship()
