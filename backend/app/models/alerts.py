"""银发守护告警：值班处置归 B，呼救链路写入归 A。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .elders import Elder


class Alert(Base):
    """银发守护告警。kind: sos 呼救 / fall 跌倒 / no_checkin 未报平安。status 流转见 rules.eldercare.ALERT_STATUS。"""

    __tablename__ = "alert"
    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id"))
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    handled_at: Mapped[datetime | None] = mapped_column(DateTime)
    handled_by: Mapped[str] = mapped_column(String(40), default="")
    outcome: Mapped[str] = mapped_column(String(20), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id"))
    # 呼救链路（A，D-138）：从哪来（rules.SOS_SOURCES）、家属谁在什么时候点了什么确认（rules.ACK_ACTIONS）、什么时候升级值班
    source: Mapped[str] = mapped_column(String(20), default="")
    acked_at: Mapped[datetime | None] = mapped_column(DateTime)
    acked_by: Mapped[str] = mapped_column(String(40), default="")
    ack_action: Mapped[str] = mapped_column(String(20), default="")
    escalated_at: Mapped[datetime | None] = mapped_column(DateTime)
    elder: Mapped[Elder] = relationship()
    events: Mapped[list["AlertEvent"]] = relationship(order_by="AlertEvent.id", cascade="all, delete-orphan")


class AlertEvent(Base):
    __tablename__ = "alert_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    alert_id: Mapped[int] = mapped_column(ForeignKey("alert.id"))
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    text: Mapped[str] = mapped_column(Text)
