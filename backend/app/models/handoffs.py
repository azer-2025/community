"""人工转接与坐席（B）。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident
from .staff import Staff


class Handoff(Base):
    """转人工会话。messages 里含转人工前与智能体的完整对话，坐席接手后继续追加。"""

    __tablename__ = "handoff"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    reason: Mapped[str] = mapped_column(String(100), default="")
    status: Mapped[str] = mapped_column(String(10), default="waiting")  # waiting / active / closed
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    resident: Mapped[Resident] = relationship()
    staff: Mapped[Staff | None] = relationship()
    messages: Mapped[list["HandoffMessage"]] = relationship(order_by="HandoffMessage.id", cascade="all, delete-orphan")


class HandoffMessage(Base):
    __tablename__ = "handoff_message"
    id: Mapped[int] = mapped_column(primary_key=True)
    handoff_id: Mapped[int] = mapped_column(ForeignKey("handoff.id"))
    sender: Mapped[str] = mapped_column(String(10))  # resident / ai / staff / system
    text: Mapped[str] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
