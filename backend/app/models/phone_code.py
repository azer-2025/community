"""手机号验证码（D-114，规则见 docs/rules/phone_code.md）：一次获取一条记录，只存摘要。"""

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class PhoneCode(Base):
    __tablename__ = "phone_code"
    __table_args__ = (Index("ix_phone_code_lookup", "phone", "purpose", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    phone: Mapped[str] = mapped_column(String(20))
    purpose: Mapped[str] = mapped_column(String(30))  # rules/phone_code.py 的 PURPOSES
    digest: Mapped[str] = mapped_column(String(64))  # HMAC(SECRET_KEY, 手机号 + 用途 + 验证码)
    wrong: Mapped[int] = mapped_column(Integer, default=0)  # 输错了几次
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)  # 用过或作废的时间
