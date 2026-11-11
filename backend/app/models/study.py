"""成长伙伴：儿童档案（B，docs/rules/children.md）。

只记称呼、年级、家长和时长设置，不收集和学习无关的信息。儿童档案里登记的家长都能看学习记录，同户其他居民看不到。
家长删除档案后，学习记录、错题本、周报一起删除（各表建时都挂在 child_id 上并级联删除）。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, false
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
    # 家长设的可用时段（B4-45），北京时间 HH:MM，只能在夜间不能用的时段之外
    window_start: Mapped[str] = mapped_column(String(5), default="06:00", server_default="06:00")
    window_end: Mapped[str] = mapped_column(String(5), default="22:00", server_default="22:00")
    consent_at: Mapped[datetime] = mapped_column(DateTime)  # 家长单独同意儿童个人信息处理规则的时间
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    guardians: Mapped[list["ChildGuardian"]] = relationship(cascade="all, delete-orphan")
    kids_sessions: Mapped[list["KidsSession"]] = relationship(back_populates="child", cascade="all, delete-orphan")
    questions: Mapped[list["StudyQuestion"]] = relationship(cascade="all, delete-orphan")
    usages: Mapped[list["StudyUsage"]] = relationship(cascade="all, delete-orphan")
    blocks: Mapped[list["StudyBlock"]] = relationship(cascade="all, delete-orphan")
    explains: Mapped[list["StudyExplain"]] = relationship(cascade="all, delete-orphan")
    reports: Mapped[list["StudyReport"]] = relationship(cascade="all, delete-orphan")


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
    """孩子问的一道题：拍照认出来的（B2-53）、打字问的、举一反三出的（B4-43）。照片 7 天后删除（B5-47），文字留给错题本。

    拍过来问、打字问的题都进错题本（B4-42），按知识点归类；孩子在对话里自己说出了正确结果，记成「讲会了」。
    answer 是讲题前先让模型解出来的最终结果，只给代码拦「直接给答案」的回复用（B3-50），不发给孩子。
    """

    __tablename__ = "study_question"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    photo_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    question: Mapped[str] = mapped_column(Text)
    figure: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(10), default="photo", server_default="photo")  # photo、text、similar
    from_id: Mapped[int | None] = mapped_column(Integer)  # 举一反三：照着哪道题出的
    subject: Mapped[str] = mapped_column(String(10), default="", server_default="")
    knowledge: Mapped[str] = mapped_column(String(40), default="", server_default="")  # 知识点，错题本按它归类
    answer: Mapped[list[Any]] = mapped_column(JSON, default=list, server_default="[]")  # 最终结果，只给输出检查用
    hint: Mapped[str] = mapped_column(Text, default="", server_default="")  # 讲解要点（不含答案），错题本里显示
    solved: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # 孩子自己说出了正确结果
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime)
    turns: Mapped[list["StudyTurn"]] = relationship(
        cascade="all, delete-orphan", order_by="StudyTurn.id", back_populates="q"
    )


class StudyTurn(Base):
    """讲题对话的一句（B3-49）。孩子说的话遮掉手机号、身份证号再存；被内容安全拦下的不存原文（B3-51）。"""

    __tablename__ = "study_turn"
    id: Mapped[int] = mapped_column(primary_key=True)
    question_id: Mapped[int] = mapped_column(ForeignKey("study_question.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10))  # child、buddy
    content: Mapped[str] = mapped_column(Text)
    # 代码拦过的：blocked（内容安全拦下）、rewrite（直接给了答案，重写了一次）、fallback（重写还给答案，换成固定提示）
    guard: Mapped[str] = mapped_column(String(10), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    q: Mapped[StudyQuestion] = relationship(back_populates="turns")


class StudyBlock(Base):
    """内容安全拦下一次（B3-51）：家长只看到次数和时间，不存原文（docs/rules/children.md「家长能看到什么」）。"""

    __tablename__ = "study_block"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    direction: Mapped[str] = mapped_column(String(5))  # in：孩子说的；out：成长伙伴的回复
    category: Mapped[str] = mapped_column(String(20))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class StudyUsage(Base):
    """孩子一天（北京时间）的使用时长（B3-52）和家长当天的放开（B4-45）。页面在前台时每 30 秒报一次。"""

    __tablename__ = "study_usage"
    __table_args__ = (UniqueConstraint("child_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    seconds: Mapped[int] = mapped_column(Integer, default=0)
    last_beat_at: Mapped[datetime | None] = mapped_column(DateTime)
    streak_start: Mapped[datetime | None] = mapped_column(DateTime)  # 这一段连续使用从什么时候开始，提醒休息用
    extra_minutes: Mapped[int] = mapped_column(Integer, default=0)  # 家长当天加的时
    night_open: Mapped[bool] = mapped_column(Boolean, default=False)  # 家长当天放开一次夜间和时段限制


class StudyExplain(Base):
    """孩子问的一个知识点讲解（B5-46）。"""

    __tablename__ = "study_explain"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    topic: Mapped[str] = mapped_column(String(40))
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class StudyReport(Base):
    """学习周报（B5-45）：每周日出这一周（周一到周日）的汇总，站内信推给档案里的家长。"""

    __tablename__ = "study_report"
    __table_args__ = (UniqueConstraint("child_id", "week_start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(Date)  # 这一周的周一
    data: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
