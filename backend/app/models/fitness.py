"""健身教练（A，D-133）：问卷、大模型排的 4 周训练计划、每天打卡、拍照纠正动作的建议、社区健身房与球馆。

规则见 docs/rules/fitness.md。动作照片看完就删，只留建议；计划和建议是 AI 生成的，页面标「AI 生成」。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class FitnessProfile(Base):
    """问卷：一人一份，改了再排计划。"""

    __tablename__ = "fitness_profile"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    goal: Mapped[str] = mapped_column(String(12))  # rules.GOALS
    level: Mapped[str] = mapped_column(String(10))  # rules.LEVELS
    minutes: Mapped[int] = mapped_column()
    days_per_week: Mapped[int] = mapped_column()
    equipment: Mapped[list] = mapped_column(JSON)  # rules.EQUIPMENT 的键
    limits: Mapped[str] = mapped_column(String(100), default="")  # 伤病、要注意的
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class FitnessPlan(Base):
    """一份 4 周计划。weeks 每周：week、focus 这周练什么、days 每天：day 第几天、title、minutes、items 每个动作：name、amount 多少、tip 要点。
    同时只有一份在用的（active）；重新排时旧的停用。"""

    __tablename__ = "fitness_plan"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    weeks: Mapped[list] = mapped_column(JSON)
    profile: Mapped[dict] = mapped_column(JSON)  # 排计划时的问卷，备查
    start_date: Mapped[date] = mapped_column(Date)  # 北京日期
    active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class FitnessCheckin(Base):
    """练完打卡：计划里第几周第几天；同一天的训练只打一次。"""

    __tablename__ = "fitness_checkin"
    __table_args__ = (UniqueConstraint("plan_id", "week", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("fitness_plan.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    week: Mapped[int] = mapped_column()
    day: Mapped[int] = mapped_column()
    on_date: Mapped[date] = mapped_column(Date)  # 哪天练的（北京日期）
    feel: Mapped[str] = mapped_column(String(10))  # rules.FEELS
    minutes: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class FitnessForm(Base):
    """一次拍照纠正动作。advice：visible 看不看得清、good 做得好的、fixes 每条 problem 问题和 how 怎么改、safety 安全提醒。"""

    __tablename__ = "fitness_form"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    exercise: Mapped[str] = mapped_column(String(20))
    photos: Mapped[int] = mapped_column(default=1)
    advice: Mapped[dict] = mapped_column(JSON)
    cost_yuan: Mapped[float] = mapped_column(Float, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class FitnessVenue(Base):
    """社区健身房、球馆（一期是演示数据，D-133）。"""

    __tablename__ = "fitness_venue"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(20))  # rules.VENUE_KINDS
    address: Mapped[str] = mapped_column(String(80))
    hours: Mapped[str] = mapped_column(String(40))
    price: Mapped[str] = mapped_column(String(40))  # 「免费」「20 元 / 次」
    phone: Mapped[str] = mapped_column(String(20), default="")
    distance_m: Mapped[int] = mapped_column(default=0)
    tags: Mapped[list] = mapped_column(JSON)
    intro: Mapped[str] = mapped_column(String(200), default="")
