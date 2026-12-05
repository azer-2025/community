"""作文批改（D-135，docs/rules/kids_learning.md「作文批改」）：孩子交的一篇作文和批改结果。

批改在后台做（模型要十几秒到半分钟）：queued → running → done / failed。作文照片认完字就删，这里只存文字。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .study import ChildProfile


class EssayReview(Base):
    __tablename__ = "essay_review"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    grade: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(40))
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(10), default="text")  # photo 拍的 / text 输入的
    status: Mapped[str] = mapped_column(String(10), default="queued", index=True)
    score: Mapped[int | None] = mapped_column(Integer)
    band: Mapped[str] = mapped_column(String(10), default="")
    overall: Mapped[str] = mapped_column(Text, default="")  # 总评
    paragraphs: Mapped[list[Any]] = mapped_column(JSON, default=list)  # [{"text","good","problem","suggest"}]
    typos: Mapped[list[Any]] = mapped_column(JSON, default=list)  # [{"kind":"错别字|病句","wrong","right","why"}]
    model_essay: Mapped[str] = mapped_column(Text, default="")  # 参考范文（AI 生成）
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    child: Mapped[ChildProfile] = relationship(
        backref=backref("essay_reviews", cascade="all, delete-orphan", passive_deletes=True)
    )
    corrections: Mapped[list["EssayCorrection"]] = relationship(back_populates="review", cascade="all, delete-orphan")


class EssayCorrection(Base):
    """孩子收藏的批改条目，保留当时看到的原文、建议和讲解。"""

    __tablename__ = "essay_correction"
    __table_args__ = (UniqueConstraint("review_id", "typo_index", name="uq_essay_correction_review_typo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    review_id: Mapped[int] = mapped_column(ForeignKey("essay_review.id", ondelete="CASCADE"))
    typo_index: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(8))
    wrong: Mapped[str] = mapped_column(String(100))
    right: Mapped[str] = mapped_column(String(100))
    why: Mapped[str] = mapped_column(String(100))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    review: Mapped[EssayReview] = relationship(back_populates="corrections")
