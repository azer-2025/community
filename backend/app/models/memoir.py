"""家族回忆录（A，D-132）：一本书（memoir_book）、章节（memoir_chapter）、章节配图（memoir_photo）、印制申请（memoir_print）。

规则见 docs/rules/memoir.md。书挂在房屋上，同户成员（D-109）都能看、能改。口述原话（raw）是转好的文字和打的字，
录音转完就不留；正文（text）由大模型从口述整理，居民可以改。照片转存在 hys-memoir 桶。
"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MemoirBook(Base):
    __tablename__ = "memoir_book"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    household_group: Mapped[str] = mapped_column(String(10))  # 住户组（services/household.py）：同组的人才算同户
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    title: Mapped[str] = mapped_column(String(60))
    narrator: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MemoirChapter(Base):
    __tablename__ = "memoir_chapter"
    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("memoir_book.id"), index=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(40))
    raw: Mapped[str] = mapped_column(Text, default="")  # 口述原话：每段一行开头标「录音」「打字」
    text: Mapped[str] = mapped_column(Text, default="")  # 正文
    ai_written: Mapped[bool] = mapped_column(Boolean, default=False)  # 正文是 AI 整理的（末尾带标识）
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MemoirPhoto(Base):
    __tablename__ = "memoir_photo"
    id: Mapped[int] = mapped_column(primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("memoir_chapter.id"), index=True)
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    caption: Mapped[str] = mapped_column(String(80), default="")
    source: Mapped[str] = mapped_column(String(10), default="upload")  # upload 现传、album 从 AI 相册选
    sort: Mapped[int] = mapped_column(Integer, default=0)
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MemoirPrint(Base):
    __tablename__ = "memoir_print"
    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("memoir_book.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    size: Mapped[str] = mapped_column(String(10))  # rules.PRINT_SIZES 的键
    copies: Mapped[int] = mapped_column(Integer)
    contact: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    note: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(10), default="submitted")  # rules.PRINT_STATUSES 的键
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
