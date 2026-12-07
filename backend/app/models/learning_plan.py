"""儿童学习规划。"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .study import ChildProfile


class LearningPlan(Base):
    __tablename__ = "learning_plan"
    __table_args__ = (Index("ix_learning_plan_child_updated", "child_id", "updated_at", "id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"))
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    title: Mapped[str] = mapped_column(String(80))
    goal: Mapped[str] = mapped_column(String(500))
    deadline: Mapped[date] = mapped_column(Date)
    daily_minutes: Mapped[int] = mapped_column(Integer)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    child: Mapped[ChildProfile] = relationship()
