"""绘本伴读（D-135，docs/rules/kids_learning.md「绘本伴读」）：孩子的一本绘本和每一页。

生成在后台做：writing 写故事 → drawing 画插图（画好一页显示一页）→ done；failed 失败、blocked 故事没过内容安全。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .study import ChildProfile


class Picturebook(Base):
    __tablename__ = "picturebook"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    theme: Mapped[str] = mapped_column(String(20))
    hero: Mapped[str] = mapped_column(String(20))
    age: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(40), default="")
    hero_look: Mapped[str] = mapped_column(String(100), default="")  # 主角外形，每页插图都按它画
    status: Mapped[str] = mapped_column(String(10), default="writing", index=True)
    questions: Mapped[list[Any]] = mapped_column(JSON, default=list)  # [{"q","options":[3 个],"answer":序号,"why"}]
    answers: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 孩子读完选的答案
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)  # 读完答过题
    pages: Mapped[list["PicturebookPage"]] = relationship(cascade="all, delete-orphan", order_by="PicturebookPage.no")
    child: Mapped[ChildProfile] = relationship(
        backref=backref("picturebooks", cascade="all, delete-orphan", passive_deletes=True)
    )


class PicturebookPage(Base):
    __tablename__ = "picturebook_page"
    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("picturebook.id", ondelete="CASCADE"), index=True)
    no: Mapped[int] = mapped_column(Integer)  # 第几页，从 1 起
    text: Mapped[str] = mapped_column(Text)
    scene: Mapped[str] = mapped_column(Text, default="")  # 插图画什么（给生图模型）
    image_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    status: Mapped[str] = mapped_column(String(10), default="queued")  # queued / done / failed
