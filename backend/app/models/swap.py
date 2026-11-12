"""邻里闲置（A，D-132）：居民拍照识别估价后发布的闲置（swap_item）、照片（swap_photo）、我想要（swap_want）。

规则见 docs/rules/swap.md。一套部署就是一个小区：只有绑定了房屋的居民能看。一期不做线上支付，面交自提。
照片由中台从居民上传的照片转存进 hys-swap 桶；识别时就建好（item_id 为空），发布时挂到闲置上。
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class SwapItem(Base):
    __tablename__ = "swap_item"
    __table_args__ = (Index("ix_swap_item_list", "status", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 卖家
    title: Mapped[str] = mapped_column(String(60))
    description: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(20))  # rules.CATEGORIES 的键
    condition: Mapped[str] = mapped_column(String(20))  # rules.CONDITIONS 的键
    price_fen: Mapped[int] = mapped_column(Integer, default=0)  # 0 是免费送
    pickup: Mapped[str] = mapped_column(String(60), default="")  # 自提地点
    status: Mapped[str] = mapped_column(String(10), default="on")  # rules.STATUSES 的键
    ai: Mapped[dict | None] = mapped_column(JSON)  # 识图给的建议（物品名、参考价……），留着对照
    want_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sold_at: Mapped[datetime | None] = mapped_column(DateTime)


class SwapPhoto(Base):
    __tablename__ = "swap_photo"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 谁传的
    item_id: Mapped[int | None] = mapped_column(ForeignKey("swap_item.id"), index=True)  # 发布前是空
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))  # 大图
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SwapWant(Base):
    __tablename__ = "swap_want"
    __table_args__ = (UniqueConstraint("item_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("swap_item.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 想要的人
    note: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(10), default="waiting")  # rules.WANT_STATUSES 的键
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
