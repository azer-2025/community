"""居民绑定房屋（A，D-128）：台账核对没通过的记录，按手机号限次数（docs/rules/resident.md）。

居民和房屋本身在 models/houses.py（B 的台账），绑定成功就是把台账里那条居民记为 activated。
"""

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class ResidentBindFail(Base):
    __tablename__ = "resident_bind_fail"
    __table_args__ = (Index("ix_resident_bind_fail_phone", "phone", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    phone: Mapped[str] = mapped_column(String(20))
    house_id: Mapped[int] = mapped_column(Integer)  # 居民选的房屋，不建外键：台账删了房屋这条记录也留着计数
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
