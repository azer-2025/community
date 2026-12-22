from datetime import datetime

from sqlalchemy import JSON, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class PointEntry(Base):
    """居民专用。正向流水兼作批次，金额单位为千分之一积分。"""

    __tablename__ = "resident_point_entry"
    __table_args__ = (UniqueConstraint("resident_id", "ref"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    job: Mapped[str | None] = mapped_column(String(64), unique=True)
    ref: Mapped[str] = mapped_column(String(96))
    title: Mapped[str] = mapped_column(String(100))
    kind: Mapped[str] = mapped_column(String(24))
    amount: Mapped[int]
    remaining: Mapped[int] = mapped_column(default=0)
    expires: Mapped[datetime | None]
    created: Mapped[datetime] = mapped_column(default=utcnow)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
