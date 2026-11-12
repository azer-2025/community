"""工单：建单与派单归 A，进度、催单与看板归 B。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import House, Resident
from .storage import StoredFile
from .workers import Worker


class Ticket(Base):
    __tablename__ = "ticket"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(20), unique=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    category: Mapped[str] = mapped_column(String(20))
    urgency: Mapped[str] = mapped_column(String(10), default="normal")
    title: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="pending")
    source: Mapped[str] = mapped_column(String(10), default="ai")  # ai / manual / alarm
    worker_id: Mapped[int | None] = mapped_column(ForeignKey("worker.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime)
    due_at: Mapped[datetime] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    rating: Mapped[int | None] = mapped_column(Integer)
    comment: Mapped[str] = mapped_column(Text, default="")
    house: Mapped[House] = relationship()
    resident: Mapped[Resident | None] = relationship()
    worker: Mapped[Worker | None] = relationship()
    events: Mapped[list["TicketEvent"]] = relationship(order_by="TicketEvent.id", cascade="all, delete-orphan")


class TicketEvent(Base):
    __tablename__ = "ticket_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("ticket.id"))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    actor: Mapped[str] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(String(40))
    note: Mapped[str] = mapped_column(Text, default="")
    # 这条记录带的照片：居民报修时拍的、师傅完工拍的（B1-18）
    photos: Mapped[list["TicketPhoto"]] = relationship(order_by="TicketPhoto.id")


class TicketPhoto(Base):
    """工单照片（A3-20、A3-21，D-129）：直传的原图压成大图、缩略图存进 tickets 桶，原图留着不外发。

    业务接口（报修、对话发图）用原图的 file_id 引用；先传照片、后建单，所以没挂到处理记录上时 event_id 是空的。
    看照片只给临时链接，谁能看见 services/ticket_photos.py。
    """

    __tablename__ = "ticket_photo"
    id: Mapped[int] = mapped_column(primary_key=True)
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"), unique=True)  # 原图
    large_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    width: Mapped[int] = mapped_column(Integer)  # 原图摆正后的宽高
    height: Mapped[int] = mapped_column(Integer)
    uploader: Mapped[str] = mapped_column(String(40), index=True)  # resident:<居民 id>，同 stored_file.uploader
    event_id: Mapped[int | None] = mapped_column(ForeignKey("ticket_event.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    large: Mapped[StoredFile] = relationship(foreign_keys=[large_id])
    thumb: Mapped[StoredFile] = relationship(foreign_keys=[thumb_id])
