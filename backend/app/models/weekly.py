"""学情周报（D-135，docs/rules/kids_learning.md「学情周报」）：给家长看的一周汇总、AI 点评，推荐社区托管与兴趣班。"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .study import ChildProfile


class WeeklyOrg(Base):
    """社区托管、兴趣班机构（演示数据灌）。只展示信息和电话，不在居民端下单。"""

    __tablename__ = "weekly_org"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))  # rules/kids_learning.py 的 ORG_KINDS
    name: Mapped[str] = mapped_column(String(40))
    tags: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 擅长：英语、作文、阅读、数学、作业辅导……
    age_min: Mapped[int] = mapped_column(Integer, default=3)
    age_max: Mapped[int] = mapped_column(Integer, default=15)
    address: Mapped[str] = mapped_column(String(80), default="")
    hours: Mapped[str] = mapped_column(String(60), default="")
    price: Mapped[str] = mapped_column(String(60), default="")
    phone: Mapped[str] = mapped_column(String(20), default="")
    intro: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(default=True)


class WeeklyReport(Base):
    __tablename__ = "weekly_report"
    __table_args__ = (UniqueConstraint("child_id", "week_start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(Date)  # 这一周的周一（北京时间）
    data: Mapped[dict[str, Any]] = mapped_column(JSON)  # 各服务的汇总数字
    comment: Mapped[str] = mapped_column(Text, default="")  # AI 写的点评
    advice: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 下周建议
    org_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 推荐的机构
    created_by: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    child: Mapped[ChildProfile] = relationship(
        backref=backref("weekly_reports", cascade="all, delete-orphan", passive_deletes=True)
    )
