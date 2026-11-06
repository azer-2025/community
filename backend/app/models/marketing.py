"""营销内容（B，D-203）：AI 生成的文案草稿，商户确认后发布到各渠道。

渠道见 app/rules/marketing.py 的 CHANNELS（朋友圈 / 小红书 / 抖音脚本，照 agents/marketing-copy/prompt.md）。推送到居民端
「周边好店」是发布出口，不是写稿渠道，每户每周最多 2 条（W4 写进 docs/rules/marketing.md）。
状态：draft 草稿 / confirmed 商户已确认 / published 已发布 / withdrawn 已下架。
生成的内容要标「AI 生成」（docs/rules/ai_label.md）；违禁词检查结果存在 flagged（B2-59）。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MarketingContent(Base):
    __tablename__ = "marketing_content"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))  # 空 = 全部门店
    channel: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(60), default="")
    body: Mapped[str] = mapped_column(Text)
    product_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 写到的商品（shop_product.id）
    brief: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 生成时商户填的要求：主题、优惠、语气
    flagged: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 命中的违禁词：词、位置、类别
    ai_generated: Mapped[bool] = mapped_column(default=True)
    status: Mapped[str] = mapped_column(String(10), default="draft", index=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    confirmed_by: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    published_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
