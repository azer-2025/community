"""通知与活动（B）。"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class Notice(Base):
    """社区通知（kind=notice）与活动（kind=activity）。"""

    __tablename__ = "notice"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))
    # 商家活动（shop_activity）同步到居民活动列表时填；物业/居委自己发的通知和活动为空
    shop_activity_id: Mapped[int | None] = mapped_column(ForeignKey("shop_activity.id"), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(100))
    body: Mapped[str] = mapped_column(Text, default="")
    place: Mapped[str] = mapped_column(String(60), default="")
    start_at: Mapped[datetime | None] = mapped_column(DateTime)
    end_at: Mapped[datetime | None] = mapped_column(DateTime)
    capacity: Mapped[int] = mapped_column(Integer, default=0)  # 0 = 不限
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    photos: Mapped[list | None] = mapped_column(JSON, default=list)  # 封面图 URL（D-262）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    signups: Mapped[list["Signup"]] = relationship(cascade="all, delete-orphan")


class Signup(Base):
    __tablename__ = "signup"
    __table_args__ = (UniqueConstraint("notice_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    notice_id: Mapped[int] = mapped_column(ForeignKey("notice.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime)
    waitlisted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    resident: Mapped[Resident] = relationship()
