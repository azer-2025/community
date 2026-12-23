"""商家活动（B）：店长 / 店员拟稿，店长发布、取消。场次、名额和地址由商家维护。"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class ShopActivity(Base):
    __tablename__ = "shop_activity"

    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    title: Mapped[str] = mapped_column(String(60))
    body: Mapped[str] = mapped_column(Text, default="")
    place: Mapped[str] = mapped_column(String(120), default="")
    join_mode: Mapped[str] = mapped_column(String(16), default="signup")  # signup 报名 / booking 预约 / coupon 领券
    fee_fen: Mapped[int] = mapped_column(Integer, default=0)
    capacity: Mapped[int] = mapped_column(Integer, default=1)
    cancel_rule: Mapped[str] = mapped_column(String(200), default="")
    poster_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    poster_thumb_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    signup_deadline: Mapped[datetime | None] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(12), default="draft", index=True)
    cancel_reason: Mapped[str] = mapped_column(String(200), default="")
    joined: Mapped[int] = mapped_column(Integer, default=0)
    created_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
    published_at: Mapped[datetime | None] = mapped_column(DateTime)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    store = relationship("MerchantStore")
    poster = relationship("StoredFile", foreign_keys=[poster_file_id])
    creator = relationship("MerchantUser")
