"""老人档案与授权（B）。"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from .houses import House


class Elder(Base):
    __tablename__ = "elder"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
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
    house: Mapped[House] = relationship()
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
