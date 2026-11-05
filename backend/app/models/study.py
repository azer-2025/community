"""成长伙伴：儿童档案（B，docs/rules/children.md）。

只记称呼、年级、家长和时长设置，不收集和学习无关的信息。儿童档案里登记的家长都能看学习记录，同户其他居民看不到。
家长删除档案后，学习记录、错题本、周报一起删除（各表建时都挂在 child_id 上并级联删除）。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class ChildProfile(Base):
    __tablename__ = "child_profile"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    nickname: Mapped[str] = mapped_column(String(20))  # 称呼，不记真名
    grade: Mapped[str] = mapped_column(String(10))  # 年级：一年级……初三
    daily_minutes: Mapped[int] = mapped_column(Integer, default=60)  # 每天可用时长，范围见 rules/children.py
    consent_at: Mapped[datetime] = mapped_column(DateTime)  # 家长单独同意儿童个人信息处理规则的时间
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    guardians: Mapped[list["ChildGuardian"]] = relationship(cascade="all, delete-orphan")


class ChildGuardian(Base):
    """登记在儿童档案里的家长：建档的家长，以及他加的同户成年居民。"""

    __tablename__ = "child_guardian"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
