"""私人助理（A，D-136）：日程、提醒、待办（assistant_item），邮件和消息起草（assistant_draft）。

数据都在中台、记在居民名下，换手机、换设备登录同一位居民就能看到（跨设备同步）。规则见 docs/rules/assistant.md。
"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class AssistantItem(Base):
    """一条日程 / 提醒 / 待办。有时间的存 start_at（UTC）；没时间的待办只有 day（北京日期）或都没有。"""

    __tablename__ = "assistant_item"
    __table_args__ = (Index("ix_assistant_item_resident_day", "resident_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    kind: Mapped[str] = mapped_column(String(10))  # rules.KINDS 的键
    title: Mapped[str] = mapped_column(String(40))
    note: Mapped[str] = mapped_column(String(200), default="")
    day: Mapped[date | None] = mapped_column(Date)  # 北京日期：日历按它排
    start_at: Mapped[datetime | None] = mapped_column(DateTime)  # 几点（UTC）；全天的、没定时间的待办是空
    end_at: Mapped[datetime | None] = mapped_column(DateTime)
    remind_before: Mapped[int | None] = mapped_column(Integer)  # 提前几分钟提醒；空是不提醒
    remind_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)  # = start_at - remind_before
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime)  # 发过站内信的时间
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    said: Mapped[str] = mapped_column(String(200), default="")  # 一句话建的：居民原话
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AssistantDraft(Base):
    """一次起草：场景、要点、语气，大模型写的稿子。"""

    __tablename__ = "assistant_draft"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # rules.DRAFT_KINDS：微信消息 / 邮件
    scene: Mapped[str] = mapped_column(String(20))  # rules.DRAFT_SCENES
    tone: Mapped[str] = mapped_column(String(10))  # rules.DRAFT_TONES
    to: Mapped[str] = mapped_column(String(40), default="")  # 发给谁
    points: Mapped[str] = mapped_column(Text)
    subject: Mapped[str] = mapped_column(String(100), default="")  # 邮件主题
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
