"""康复训练（A，D-133）：居民选的康复方案、每次训练打卡（做了哪些动作、疼痛评分）、给康复师看的分享链接。

方案内容在 app/rules/rehab.py 的 PROGRAMS（方案库），这里只记方案代码。规则见 docs/rules/rehab.md。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class RehabPlan(Base):
    """居民在练的一个方案。同时只有一个在练的（stopped_at 是空）；换方案时旧的停掉，记录还在。"""

    __tablename__ = "rehab_plan"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    program: Mapped[str] = mapped_column(String(20))  # rules.PROGRAMS 的键
    start_date: Mapped[date] = mapped_column(Date)  # 北京日期
    note: Mapped[str] = mapped_column(String(200), default="")  # 手术 / 发病情况，给康复师看
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime)


class RehabSession(Base):
    """一次训练打卡。exercises 每项：key 动作、sets 做了几组、done 做完没有。一天可以练几次，按天算完成率。"""

    __tablename__ = "rehab_session"
    __table_args__ = (Index("ix_rehab_session_plan", "plan_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("rehab_plan.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    day: Mapped[date] = mapped_column(Date)  # 北京日期
    exercises: Mapped[list] = mapped_column(JSON)
    complete: Mapped[bool] = mapped_column(default=False)  # 方案里的动作都做完了
    seconds: Mapped[int] = mapped_column(default=0)  # 练了多久（页面计时）
    pain: Mapped[int] = mapped_column()  # 练完疼几分，0～10
    note: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RehabShare(Base):
    """给康复师看的分享：一个带随机令牌的只读链接，rules.SHARE_DAYS 天有效，居民可以随时收回。"""

    __tablename__ = "rehab_share"
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("rehab_plan.id"), index=True)
    token: Mapped[str] = mapped_column(String(40), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
