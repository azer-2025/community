"""家庭规划：同一房屋、同一住户组共享。"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class FamilyPlan(Base):
    __tablename__ = "family_plan"
    __table_args__ = (
        Index("ix_family_plan_home_date", "house_id", "house_group", "plan_on", "id"),
        UniqueConstraint("house_id", "house_group", "request_key", name="uq_family_plan_request_key"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    house_group: Mapped[str] = mapped_column(String(10))
    plan_on: Mapped[date] = mapped_column(Date)
    title: Mapped[str] = mapped_column(String(60))
    content: Mapped[str] = mapped_column(Text)
    request_key: Mapped[str] = mapped_column(String(48))
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    updated_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
