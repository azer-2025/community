"""师傅档案（B）；排班与在岗规则归自动派单（A）。"""

from sqlalchemy import Boolean, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base


class Worker(Base):
    """维修师傅。skills 用逗号分隔，取值见 rules.tickets.SKILLS；shift_days 为在岗的星期，如 "12345"。"""

    __tablename__ = "worker"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20))
    skills: Mapped[str] = mapped_column(String(100))
    area: Mapped[str] = mapped_column(String(40), default="")
    shift_days: Mapped[str] = mapped_column(String(7), default="12345")
    on_duty: Mapped[bool] = mapped_column(Boolean, default=True)
