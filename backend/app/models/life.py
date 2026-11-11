"""生活助手：服务商、服务人员、价目（B，docs/life.md 第 3～5 节）。

服务大类、服务项目、计价方式的取值见 docs/life.md 第 2 节；录入接口（B2-49）按它校验。金额一律用分。
服务商状态：待审核 / 合作中 / 暂停 / 终止（docs/life.md 第 5 节）。订单表在 W3 下单（B3）时建。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class LifeProvider(Base):
    __tablename__ = "life_provider"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(4), unique=True)  # P001，录入时自动给
    name: Mapped[str] = mapped_column(String(60))  # 和营业执照一致
    short_name: Mapped[str] = mapped_column(String(8))  # 居民端显示
    credit_code: Mapped[str] = mapped_column(String(18))
    license_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    license_expires: Mapped[date | None] = mapped_column(Date)
    owner_name: Mapped[str] = mapped_column(String(40))  # 负责人，居民端不显示
    owner_phone: Mapped[str] = mapped_column(String(20))
    service_phone: Mapped[str] = mapped_column(String(20))  # 客服电话，居民在订单里拨这个
    categories: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 服务大类，可多选
    area: Mapped[str] = mapped_column(String(100), default="汉阳澍社区")  # 服务范围
    insurance: Mapped[str] = mapped_column(String(100), default="")  # 保单号和到期日，没有写「无」
    contract_from: Mapped[date | None] = mapped_column(Date)  # 合作协议签约日期
    contract_to: Mapped[date | None] = mapped_column(Date)
    settle_permille: Mapped[int | None] = mapped_column(Integer)  # 平台结算比例，千分比：100 = 10%，以协议为准（B2-66）
    bank_account: Mapped[dict[str, Any]] = mapped_column(
        JSON, default=dict
    )  # 开户名、开户行、账号；日志和导出不显示完整账号
    # 可预约时段（第 5 节）
    hours: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 周一到周日各自的开始、结束时间，休息的日子不写
    slot_minutes: Mapped[int] = mapped_column(Integer, default=60)  # 时段长度
    slot_capacity: Mapped[int] = mapped_column(Integer, default=1)  # 每时段可接
    lead_minutes: Mapped[int] = mapped_column(Integer, default=120)  # 最早提前
    max_days: Mapped[int] = mapped_column(Integer, default=7)  # 最多提前
    closed_dates: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 休息日 [[开始, 结束], …]
    status: Mapped[str] = mapped_column(String(4), default="待审核", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    workers: Mapped[list["LifeWorker"]] = relationship(cascade="all, delete-orphan", order_by="LifeWorker.id")
    prices: Mapped[list["LifePrice"]] = relationship(
        cascade="all, delete-orphan", order_by="LifePrice.id", back_populates="provider"
    )


class LifeWorker(Base):
    """服务人员（docs/life.md 第 3 节）：家电维修、保洁至少登记 1 人才能上架。"""

    __tablename__ = "life_worker"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("life_provider.id"), index=True)
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    certs: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 证书：名称、编号、到期日、照片
    active: Mapped[bool] = mapped_column(default=True)


class LifePrice(Base):
    """价目一行（docs/life.md 第 4 节）：一个服务商的一个服务项目；按次分档的每档一行。"""

    __tablename__ = "life_price"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("life_provider.id"), index=True)
    category: Mapped[str] = mapped_column(String(10))  # 服务大类
    item: Mapped[str] = mapped_column(String(40))  # 服务项目
    pricing: Mapped[str] = mapped_column(String(4))  # 计价方式：按小时 / 按面积 / 按件 / 按次，和项目一致，不能改
    price_fen: Mapped[int] = mapped_column(Integer)  # 单价
    tier: Mapped[str] = mapped_column(String(20), default="")  # 档位，按次计价才填
    minimum: Mapped[str] = mapped_column(String(40), default="")  # 起步：最少几小时、几㎡ 或起步价
    extras: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 附加费：名称、金额（分）、条件
    includes: Mapped[str] = mapped_column(String(200), default="")
    excludes: Mapped[str] = mapped_column(String(200), default="")
    duration_minutes: Mapped[int] = mapped_column(Integer, default=60)  # 预计时长，用来占时段
    note: Mapped[str] = mapped_column(Text, default="")  # 居民端详情页显示
    provider: Mapped[LifeProvider] = relationship(back_populates="prices")


class LifeOrder(Base):
    """居民端下的生活服务单在中台这边的一行（D-230）：服务单本身（派单、履约、取消规则）在运营端（D-115），
    这里只记它和中台支付单的对应关系、退了多少钱、上次同步到的状态（状态变了给居民发站内信）。金额用分。"""

    __tablename__ = "life_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(24), unique=True)  # 运营端服务单号
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    service: Mapped[str] = mapped_column(String(40))
    amount_fen: Mapped[int] = mapped_column(Integer)  # 居民实付
    pay_no: Mapped[str] = mapped_column(String(32), default="")  # 中台支付单号
    status: Mapped[str] = mapped_column(String(12), default="unpaid", index=True)  # 运营端订单状态，同步来的
    refunded_fen: Mapped[int] = mapped_column(Integer, default=0)
    done: Mapped[bool] = mapped_column(default=False, index=True)  # 已完成 / 已取消且退款退完，不再同步
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime)
