"""慢病管理（A，D-133）：血压、血糖、心率、体重记录，绑定的测量设备，家庭医生随访记录。

规则见 docs/rules/chronic.md。数据记在测量的人（居民）名下；同户成员、授权家属能帮着记、能看（同用药提醒的 D-109、D-208）。
一条记录（chronic_reading）存的时候就按规则定好级别，异常的提醒本人和授权家属（notify_message 里 biz=chronic）。
"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, Float, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class ChronicReading(Base):
    """一次测量。血压：value 收缩压、value2 舒张压、pulse 顺带测的脉搏；血糖：value + context（空腹 / 餐后 / 随机）；心率、体重：value。"""

    __tablename__ = "chronic_reading"
    __table_args__ = (Index("ix_chronic_reading_resident", "resident_id", "kind", "measured_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    kind: Mapped[str] = mapped_column(String(10))  # rules.KINDS
    value: Mapped[float] = mapped_column(Float)
    value2: Mapped[float | None] = mapped_column(Float)
    pulse: Mapped[int | None] = mapped_column()
    context: Mapped[str] = mapped_column(String(12), default="")  # 血糖：rules.GLUCOSE_CONTEXTS
    measured_at: Mapped[datetime] = mapped_column(DateTime)  # UTC
    source: Mapped[str] = mapped_column(String(10), default="manual")  # rules.SOURCES
    device_sn: Mapped[str] = mapped_column(String(40), default="")
    level: Mapped[str] = mapped_column(String(10), default="normal")  # rules.LEVELS
    level_name: Mapped[str] = mapped_column(String(20), default="")  # 「高血压 1 级」「低血糖」
    note: Mapped[str] = mapped_column(String(100), default="")
    recorded_by: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))  # 设备上报的是空
    notified: Mapped[int] = mapped_column(default=0)  # 这条提醒了几个人（本人加家属）
    family_told: Mapped[bool] = mapped_column(default=False)  # 告诉家属了没有（rules.FAMILY_QUIET_HOURS 内只告诉一次）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ChronicDevice(Base):
    """居民绑定的测量设备：厂商推送数据时按序列号找到是谁的。同一序列号同时只能绑一个人。"""

    __tablename__ = "chronic_device"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # rules.DEVICE_KINDS
    sn: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40), default="")  # 居民自己起的名字，如「客厅的血压计」
    bound_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    bound_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime)


class ChronicFollowup(Base):
    """家庭医生的一次随访。后台录入不在一期（D-133），演示数据里有几条。"""

    __tablename__ = "chronic_followup"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    doctor: Mapped[str] = mapped_column(String(20))
    team: Mapped[str] = mapped_column(String(40), default="")  # 家庭医生团队 / 卫生服务中心
    way: Mapped[str] = mapped_column(String(10))  # rules.FOLLOWUP_WAYS
    visited_on: Mapped[date] = mapped_column(Date)
    findings: Mapped[str] = mapped_column(Text, default="")  # 这次查了什么、情况怎么样
    advice: Mapped[str] = mapped_column(Text, default="")  # 医生嘱咐
    next_on: Mapped[date | None] = mapped_column(Date)  # 下次随访
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
