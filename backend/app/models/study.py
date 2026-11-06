"""成长伙伴：儿童档案（B，docs/rules/children.md）。

只记称呼、年级、家长和时长设置，不收集和学习无关的信息。儿童档案里登记的家长都能看学习记录，同户其他居民看不到。
家长删除档案后，学习记录、错题本、周报一起删除（各表建时都挂在 child_id 上并级联删除）。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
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
    kids_sessions: Mapped[list["KidsSession"]] = relationship(back_populates="child", cascade="all, delete-orphan")
    questions: Mapped[list["StudyQuestion"]] = relationship(cascade="all, delete-orphan")


class ChildGuardian(Base):
    """登记在儿童档案里的家长：建档的家长，以及他加的同户成年居民。"""

    __tablename__ = "child_guardian"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class KidsSession(Base):
    """儿童模式（B2-52，D-207）：家长在一台手机上开启后，这台手机的居民令牌换成儿童令牌，库里只存令牌的哈希。

    儿童令牌只能调成长伙伴的接口，拿去调别的服务一律 401（别的服务只认居民令牌）；退出要家长确认（docs/rules/children.md）。
    """

    __tablename__ = "kids_session"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    started_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 开启的家长
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime)  # 退出后令牌作废
    child: Mapped[ChildProfile] = relationship(back_populates="kids_sessions")


class StudyQuestion(Base):
    """孩子拍的一道题（B2-53）：照片和识别出的题目文字、图形描述。照片 7 天后删除（B5-47），文字留给错题本。"""

    __tablename__ = "study_question"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    photo_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    question: Mapped[str] = mapped_column(Text)
    figure: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
