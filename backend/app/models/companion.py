"""老人陪伴（D-134，docs/rules/companion.md）：陪伴聊天、情绪、家属提醒、读报、听戏曲目、子女留言。

聊天记在老人（居民）名下，只有本人看得到；家属只看情绪统计（companion_alert 记告诉过家属的时间，防止重复提醒）。
"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class CompanionTurn(Base):
    """陪伴聊天的一句。role：elder 老人说的、ai 陪伴回的；老人说的那句带情绪 mood（rules.MOODS）。"""

    __tablename__ = "companion_turn"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(10), default="text")  # text 打字、voice 按住说话
    mood: Mapped[str] = mapped_column(String(10), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class CompanionAlert(Base):
    """连着低落、孤独，告诉过家属一次（rules.LOW_STREAK、ALERT_GAP_HOURS）。"""

    __tablename__ = "companion_alert"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    mood: Mapped[str] = mapped_column(String(10))  # 最近一句的情绪
    told: Mapped[int] = mapped_column(Integer, default=0)  # 告诉了几位家属
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CompanionPaper(Base):
    """读报：一人一天一份，模型写好的稿子。"""

    __tablename__ = "companion_paper"
    __table_args__ = (UniqueConstraint("resident_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    day: Mapped[date] = mapped_column(Date)  # 北京日期
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CompanionOpera(Base):
    """听戏曲目：标题、剧种、简介和外部收听链接，平台上不放音频。"""

    __tablename__ = "companion_opera"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(60))
    genre: Mapped[str] = mapped_column(String(20))  # 京剧、黄梅戏、越剧、楚剧……
    intro: Mapped[str] = mapped_column(String(300), default="")
    link: Mapped[str] = mapped_column(String(300), default="")
    sort: Mapped[int] = mapped_column(Integer, default=0)


class CompanionMessage(Base):
    """子女（同户成员、授权家属）给老人的留言：文字或语音。语音存 companion 桶，played_at 老人听过的时间。"""

    __tablename__ = "companion_message"
    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    from_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    text: Mapped[str] = mapped_column(String(200), default="")
    audio_key: Mapped[str] = mapped_column(String(200), default="")
    audio_type: Mapped[str] = mapped_column(String(40), default="")
    seconds: Mapped[int] = mapped_column(Integer, default=0)
    played_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
