"""法律咨询（D-134，docs/rules/legal.md）：按场景的咨询、文书起草、转人工律师的预约。只有本人看得到。"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class LegalCase(Base):
    """一次咨询：一个场景（rules.SCENES）下的一串问答，标题取第一个问题。"""

    __tablename__ = "legal_case"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    scene: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(60))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    turns: Mapped[list["LegalTurn"]] = relationship(cascade="all, delete-orphan", order_by="LegalTurn.id")


class LegalTurn(Base):
    """咨询里的一句。role：user 居民、ai 初步意见（带依据的法律 laws、下一步 steps）。"""

    __tablename__ = "legal_turn"
    id: Mapped[int] = mapped_column(primary_key=True)
    case_id: Mapped[int] = mapped_column(ForeignKey("legal_case.id"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    text: Mapped[str] = mapped_column(Text)
    laws: Mapped[list] = mapped_column(JSON, default=list)
    steps: Mapped[list] = mapped_column(JSON, default=list)
    urgent: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class LegalDoc(Base):
    """一份起草的文书：模板（rules.TEMPLATES）、居民填的内容、模型生成的全文。"""

    __tablename__ = "legal_doc"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    template: Mapped[str] = mapped_column(String(20))
    fields: Mapped[dict] = mapped_column(JSON)
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class LegalBooking(Base):
    """约社区律师：哪天、哪个时段（rules.LAWYER_SLOTS），状态 rules.BOOKING_STATUS。"""

    __tablename__ = "legal_booking"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    scene: Mapped[str] = mapped_column(String(10))
    day: Mapped[date] = mapped_column(Date, index=True)
    slot: Mapped[str] = mapped_column(String(20))
    phone: Mapped[str] = mapped_column(String(20))
    summary: Mapped[str] = mapped_column(Text, default="")
    case_id: Mapped[int | None] = mapped_column(ForeignKey("legal_case.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(10), default="booked")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
