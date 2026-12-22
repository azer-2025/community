"""居民投诉建议与物业处理时间线。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import House, Resident
from .staff import Staff


class Complaint(Base):
    __tablename__ = "complaint"
    assignee_id: Mapped[int | None] = mapped_column()
    __table_args__ = (
        Index("ix_complaint_status_updated", "status", "updated_at", "id"),
        UniqueConstraint("resident_id", "request_key", name="uq_complaint_request_key"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str | None] = mapped_column(String(24), unique=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(12))
    category: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(80))
    content: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="submitted")
    reply: Mapped[str] = mapped_column(Text, default="")
    reply_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    request_key: Mapped[str] = mapped_column(String(48))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    replied_at: Mapped[datetime | None] = mapped_column(DateTime)
    house: Mapped[House] = relationship()
    resident: Mapped[Resident] = relationship()
    reply_staff: Mapped[Staff | None] = relationship()
    events: Mapped[list["ComplaintEvent"]] = relationship(
        cascade="all, delete-orphan",
        order_by="ComplaintEvent.id",
    )


class ComplaintEvent(Base):
    __tablename__ = "complaint_event"
    __table_args__ = (Index("ix_complaint_event_case", "complaint_id", "id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    complaint_id: Mapped[int] = mapped_column(ForeignKey("complaint.id", ondelete="CASCADE"))
    actor: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(16))
    note: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
