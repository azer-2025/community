"""居民意见反馈（D-115，规则见 docs/rules/feedback.md）：居民端提的意见存在这里，运营端从内部接口拉过去处理。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class ResidentFeedback(Base):
    __tablename__ = "resident_feedback"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    entry: Mapped[str] = mapped_column(String(12))  # rules/feedback.py 的 ENTRIES
    tag: Mapped[str] = mapped_column(String(12))  # rules/feedback.py 的 TAGS
    content: Mapped[str] = mapped_column(Text)
    question: Mapped[str] = mapped_column(Text, default="")  # 对话里提的：居民问的那句
    answer: Mapped[str] = mapped_column(Text, default="")  # 对话里提的：AI 的回答
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    resident: Mapped[Resident] = relationship()
