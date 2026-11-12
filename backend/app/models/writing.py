"""写作翻译（A，D-136）：每次写作、翻译、润色一条记录，含原文、结果和估算的 Token 用量。规则见 docs/rules/writing.md。"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class WritingRecord(Base):
    __tablename__ = "writing_record"
    __table_args__ = (Index("ix_writing_record_resident", "resident_id", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    mode: Mapped[str] = mapped_column(String(10))  # rules.MODES
    scene: Mapped[str] = mapped_column(String(20), default="")  # 写作：rules.SCENES
    tone: Mapped[str] = mapped_column(String(10), default="")
    source_lang: Mapped[str] = mapped_column(String(10), default="")  # 翻译：rules.LANGUAGES，auto 是自动识别
    target_lang: Mapped[str] = mapped_column(String(10), default="")
    source: Mapped[str] = mapped_column(Text)  # 写作的要点、要翻译 / 润色的原文
    result: Mapped[str] = mapped_column(Text)
    changes: Mapped[list] = mapped_column(JSON, default=list)  # 润色：[{"from", "to", "why"}]
    from_photo: Mapped[bool] = mapped_column(Boolean, default=False)  # 原文是拍照识别的
    tokens: Mapped[int] = mapped_column(Integer, default=0)  # 估算的 Token（rules.TOKENS_PER_CHAR）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
