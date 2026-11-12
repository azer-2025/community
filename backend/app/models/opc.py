"""社区 OPC（D-124，docs/rules/opc.md）：主理人主页与入驻审核、共享空间与预约、活动与报名。

- 需求不另建表，就是邻里社区的需求帖（community_post，kind=help）；主理人「完成需求」= 他被选中、已解决的需求条数，现算不存。
- 共享空间的预约按（空间、日期、时段）数人头：工位不超过座位数，会议室一个时段一人。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class OpcStudio(Base):
    """主理人的一人公司主页。一位居民一家；改了主页回到审核中（rules.STUDIO_FLOW）。"""

    __tablename__ = "opc_studio"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    name: Mapped[str] = mapped_column(String(16))
    field: Mapped[str] = mapped_column(String(10), index=True)  # rules.FIELDS
    intro: Mapped[str] = mapped_column(Text, default="")
    # [{"name": "海报设计", "price": "200 元起"}]，最多 rules.SERVICES_MAX 项
    services: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)  # rules.STUDIO_STATUS
    reject_reason: Mapped[str] = mapped_column(String(100), default="")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime)  # 第一次入驻的时间，「入驻 N 天」用
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    owner: Mapped[Resident] = relationship()


class OpcSpace(Base):
    """社区的共享空间：工位区（按座位）、会议室（整间）。由运营在演示数据里建，后台只看预约。"""

    __tablename__ = "opc_space"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(30))
    kind: Mapped[str] = mapped_column(String(10))  # rules.SPACE_KINDS
    seats: Mapped[int] = mapped_column(Integer, default=1)  # 工位区的座位数；会议室能坐几个人（只显示）
    place: Mapped[str] = mapped_column(String(60), default="")
    facilities: Mapped[list] = mapped_column(JSON, default=list)  # ["投屏", "白板"]
    sort: Mapped[int] = mapped_column(Integer, default=0)


class OpcBooking(Base):
    __tablename__ = "opc_booking"
    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(ForeignKey("opc_space.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)  # 北京时间的日期
    slot: Mapped[str] = mapped_column(String(5))  # rules.SLOTS
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    space: Mapped[OpcSpace] = relationship()
    resident: Mapped[Resident] = relationship()


class OpcEvent(Base):
    __tablename__ = "opc_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(10))  # rules.EVENT_KINDS
    starts_at: Mapped[datetime] = mapped_column(DateTime, index=True)  # UTC
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    place: Mapped[str] = mapped_column(String(60))
    host: Mapped[str] = mapped_column(String(30))
    intro: Mapped[str] = mapped_column(Text, default="")
    capacity: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class OpcSignup(Base):
    __tablename__ = "opc_signup"
    __table_args__ = (UniqueConstraint("event_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("opc_event.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    resident: Mapped[Resident] = relationship()
