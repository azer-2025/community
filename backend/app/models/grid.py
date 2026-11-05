"""网格助手：走访记录（B，原型 B1-39）。

网格员（后台角色 grid，B2-63）每次走访一条：对象、时间、事项、跟进。待跟进的按 follow_up_on 出到期提醒（B4-60）。
语音转文字、AI 整理诉求在 W3（B3-63、B3-64）；替居民报修用 A 的后台手工建单，工单编号记在 ticket_id。
"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class GridVisit(Base):
    __tablename__ = "grid_visit"
    id: Mapped[int] = mapped_column(primary_key=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"), index=True)  # 网格员
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)  # 走访的户
    resident_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))  # 见到的居民，没见到人为空
    visited_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    topic: Mapped[str] = mapped_column(String(20), default="")  # 事项类别：日常走访、政策宣传、安全检查、矛盾调解……
    notes: Mapped[str] = mapped_column(Text, default="")  # 情况：居民说了什么、看到了什么
    needs: Mapped[str] = mapped_column(Text, default="")  # 诉求
    follow_up: Mapped[str] = mapped_column(Text, default="")  # 待办：要跟进的事，空 = 不用跟进
    follow_up_on: Mapped[date | None] = mapped_column(Date, index=True)  # 跟进到期日
    done_at: Mapped[datetime | None] = mapped_column(DateTime)  # 跟进完成时间
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id"))  # 替居民报修建的工单
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
