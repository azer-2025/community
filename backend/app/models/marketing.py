"""营销内容（B，D-203）：AI 生成的文案草稿，商户确认后发布到各渠道。

渠道见 app/rules/marketing.py 的 CHANNELS（朋友圈 / 小红书 / 抖音脚本，照 agents/marketing-copy/prompt.md）。推送到居民端
「周边好店」是发布出口，不是写稿渠道，每户每周的上限见 docs/rules/marketing.md「社区推送」。
状态：draft 草稿 / confirmed 商户已确认 / published 已发布 / withdrawn 已下架。
生成的内容要标「AI 生成」（docs/rules/ai_label.md）；违禁词检查结果存在 flagged（B2-59）。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Date, DateTime, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MarketingContent(Base):
    __tablename__ = "marketing_content"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))  # 空 = 全部门店
    channel: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(60), default="")  # 小红书笔记的标题（B4-53）
    body: Mapped[str] = mapped_column(Text)
    tags: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 小红书笔记的话题标签，不带 #
    shots: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 抖音脚本的镜头：序号、秒数、画面、台词（B3-58）
    image_file_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # AI 配图（B4-52），stored_file.id
    source_id: Mapped[int | None] = mapped_column(ForeignKey("marketing_content.id"))  # 从哪条历史稿复制来（B3-59）
    product_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 写到的商品（shop_product.id）
    brief: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 生成时商户填的要求：主题、优惠、语气
    flagged: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 命中的违禁词：词、位置、类别
    ai_generated: Mapped[bool] = mapped_column(default=True)
    status: Mapped[str] = mapped_column(String(10), default="draft", index=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    confirmed_by: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    published_at: Mapped[datetime | None] = mapped_column(DateTime)
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime)
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime)  # 推给居民的时间，一条只推一次（B4-54）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MarketingOptin(Base):
    """居民在周边好店里打开了「接收周边商户消息」（默认关，B4-54）。关掉就删这一行。"""

    __tablename__ = "marketing_optin"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MarketingPush(Base):
    """推给一位居民的一条内容。每户每周的上限按 house_id 数（B4-55）。"""

    __tablename__ = "marketing_push"
    __table_args__ = (UniqueConstraint("content_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    content_id: Mapped[int] = mapped_column(ForeignKey("marketing_content.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    opened_at: Mapped[datetime | None] = mapped_column(DateTime)


class MarketingEvent(Base):
    """效果统计（B5-53）：居民浏览、点击一条内容。同一位居民同一天同一种只记一次。"""

    __tablename__ = "marketing_event"
    __table_args__ = (UniqueConstraint("content_id", "resident_id", "kind", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    content_id: Mapped[int] = mapped_column(ForeignKey("marketing_content.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    kind: Mapped[str] = mapped_column(String(10))  # view / click，见 rules/marketing.py 的 EVENTS
    day: Mapped[date] = mapped_column(Date)  # 北京日期
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
