"""老人档案与授权（B）。"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from .houses import House, Resident


class Elder(Base):
    __tablename__ = "elder"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    # 老人自己在居民档案里的那条记录（D-208）：用药、问诊记在居民名下，靠它找到老人档案和家属联系人；不在台账里的为空
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    age: Mapped[int] = mapped_column(Integer)
    phone: Mapped[str] = mapped_column(String(20), default="")
    lives_alone: Mapped[bool] = mapped_column(Boolean, default=False)
    health_note: Mapped[str] = mapped_column(Text, default="")
    device_id: Mapped[str] = mapped_column(String(40), default="")
    checkin_time: Mapped[str] = mapped_column(String(5), default="09:00")
    last_checkin: Mapped[date | None] = mapped_column(Date)
    consent_at: Mapped[datetime | None] = mapped_column(DateTime)  # 授权书签署时间
    health_consent: Mapped[bool] = mapped_column(Boolean, default=False)  # 健康信息单独同意
    # 以下是银发守护（A，D-138）用的：最近一次报平安的时间、未报平安第一段提醒的时间、外出暂停起止（北京日期）、设备心跳与电量
    last_checkin_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_checkin_source: Mapped[str] = mapped_column(String(24), default="", server_default="")
    checkin_reminded_at: Mapped[datetime | None] = mapped_column(DateTime)
    away_from: Mapped[date | None] = mapped_column(Date)
    away_to: Mapped[date | None] = mapped_column(Date)
    away_note: Mapped[str] = mapped_column(String(60), default="")
    device_seen_at: Mapped[datetime | None] = mapped_column(DateTime)
    device_battery: Mapped[int | None] = mapped_column(Integer)
    house: Mapped[House] = relationship()
    resident: Mapped[Resident | None] = relationship()
    contacts: Mapped[list["FamilyContact"]] = relationship(
        order_by="FamilyContact.priority", cascade="all, delete-orphan"
    )


class FamilyContact(Base):
    __tablename__ = "family_contact"
    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id"))
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    relation: Mapped[str] = mapped_column(String(10))
    priority: Mapped[int] = mapped_column(Integer, default=1)
