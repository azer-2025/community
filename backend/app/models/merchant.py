"""商户端账号：商户、门店、商户账号（B，docs/merchant.md 第 2 节）。

商户账号和员工（Staff）、居民是三张表，令牌按 kind 隔离（D-201）。角色、状态的取值和规则在 B2「商户登录」「入驻审核」时
写进 app/rules/merchant.py 与 docs/rules/merchant.md。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .staff import Staff


class Merchant(Base):
    """一个营业主体一条。状态：pending 待审核 / approved 已通过 / rejected 已驳回 / disabled 已停用。"""

    __tablename__ = "merchant"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    credit_code: Mapped[str] = mapped_column(String(18), unique=True)  # 统一社会信用代码
    license_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 营业执照照片
    contact_name: Mapped[str] = mapped_column(String(40))
    contact_phone: Mapped[str] = mapped_column(String(20))
    category: Mapped[str] = mapped_column(String(20))  # 经营类别：餐饮、便利店、生鲜……
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)
    reject_reason: Mapped[str] = mapped_column(String(200), default="")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    reviewer: Mapped[Staff | None] = relationship()
    stores: Mapped[list["MerchantStore"]] = relationship(back_populates="merchant", order_by="MerchantStore.id")


class MerchantStore(Base):
    """门店：一个商户可以有多家。"""

    __tablename__ = "merchant_store"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    address: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str] = mapped_column(String(20), default="")
    hours: Mapped[str] = mapped_column(String(60), default="")  # 营业时间，如「08:00–22:00」
    is_open: Mapped[bool] = mapped_column(Boolean, default=True)  # 是否营业
    # 收钱的设置（D-235，docs/rules/shop.md「线上支付」「结算」）：收银方式、平台佣金、结算周期
    pay_mode: Mapped[str] = mapped_column(
        String(10), default="offline", server_default="offline"
    )  # offline 线下付 / online 线上付（rules/shop.py 的 PAY_MODES）
    commission_bp: Mapped[int | None] = mapped_column(Integer)  # 佣金万分之几；空 = 用默认 COMMISSION_BP_DEFAULT
    settle_cycle: Mapped[str] = mapped_column(
        String(10), default="day", server_default="day"
    )  # day 按天 / week 按周 / month 按月（rules/shop.py 的 SETTLE_CYCLES）
    merchant: Mapped[Merchant] = relationship(back_populates="stores")


class MerchantUser(Base):
    """商户账号：店长、店员。一期一个手机号只属于一个商户。角色：owner 店长 / clerk 店员。"""

    __tablename__ = "merchant_user"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    phone: Mapped[str] = mapped_column(String(20), unique=True)
    name: Mapped[str] = mapped_column(String(40), default="")
    role: Mapped[str] = mapped_column(String(10))
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))  # 店员所属门店；店长为空 = 全部门店
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # 自己的通知开关（rules/merchant.py 的 NOTIFY），只存改过的，没存的按默认（都开）
    notify: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    merchant: Mapped[Merchant] = relationship()
    store: Mapped[MerchantStore | None] = relationship()


class MerchantLog(Base):
    """操作日志（D-221，docs/rules/merchant.md「操作日志」）：店长店员在商户端改数据、发内容留痕，店长看。

    action 取 rules.merchant.LOG_ACTIONS；target 是对象（「东门店 12 号」「洪湖莲藕」），detail 是改了什么。
    """

    __tablename__ = "merchant_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))  # 哪家门店的事；不分门店的为空
    action: Mapped[str] = mapped_column(String(20))
    target: Mapped[str] = mapped_column(String(60), default="")
    detail: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    user: Mapped[MerchantUser] = relationship()
    store: Mapped[MerchantStore | None] = relationship()
