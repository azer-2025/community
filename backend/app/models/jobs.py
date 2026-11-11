"""定时任务（A4-25、A4-26，D-119）：每个任务一行状态（下次什么时候跑、谁在跑），每次执行一条记录。"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class JobState(Base):
    __tablename__ = "job_state"
    name: Mapped[str] = mapped_column(String(60), primary_key=True)
    next_at: Mapped[datetime] = mapped_column(DateTime)  # 下次该跑的时间（UTC）
    locked_until: Mapped[datetime | None] = mapped_column(DateTime)  # 有进程在跑时锁到这个时间，别的进程不跑


class JobRun(Base):
    __tablename__ = "job_run"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    seconds: Mapped[float] = mapped_column(Float, default=0)
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    result: Mapped[str] = mapped_column(Text, default="")  # 任务返回的一句话（如「提醒了 3 人」）或出错信息
    count: Mapped[int] = mapped_column(Integer, default=0)  # 任务处理了几条
