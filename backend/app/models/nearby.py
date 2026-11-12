"""附近商圈（D-118，docs/rules/nearby.md）：店铺主页、到店买单、消费后评价。

- 店铺主页（nearby_shop）是居民看到的那一页；入驻了的商户门店用 store_id 关联到 merchant_store（B 的商户端），
  没入驻的周边店也能有主页。距离存离小区大门的步行米数（一期只有一个小区）。
- 买单（nearby_order）：居民在店里付钱，挂一张支付单（payments，biz=nearby）。付过款才能评价，一笔买单评一次。
- 评分和评价数存在店铺上（列表排序用），每次有新评价重算；入驻门店连周边好店线上下单的评价（shop_review）一起算（D-224）；「大家说」是大模型对评价的总结，存起来，评价数变了再总结。
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident
from .merchant import MerchantStore


class NearbyShop(Base):
    __tablename__ = "nearby_shop"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"), unique=True)  # 入驻门店
    name: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(10), index=True)  # rules.CATEGORIES
    sub: Mapped[str] = mapped_column(String(20), default="")  # 细分，如「早餐」「面馆」
    address: Mapped[str] = mapped_column(String(80))
    landmark: Mapped[str] = mapped_column(String(30), default="")  # 「小区东门对面」
    distance_m: Mapped[int] = mapped_column(Integer)  # 离小区大门步行米数
    phone: Mapped[str] = mapped_column(String(20), default="")
    hours: Mapped[str] = mapped_column(String(40), default="")
    avg_fen: Mapped[int] = mapped_column(Integer, default=0)  # 人均
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)  # 「老人常去」「可送上门」
    intro: Mapped[str] = mapped_column(String(200), default="")
    photo_ids: Mapped[list[int]] = mapped_column(JSON, default=list)  # 门店照片 stored_file，第一张是封面
    thumb_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    deal: Mapped[str] = mapped_column(String(40), default="")  # 店里的优惠，如「买单满 100 减 10」（店家线下兑现）
    rating_sum: Mapped[int] = mapped_column(Integer, default=0)
    review_count: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[list[dict]] = mapped_column(JSON, default=list)  # 大家说：[{text, count}]
    summary_of: Mapped[int] = mapped_column(Integer, default=0)  # 总结时有几条评价
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    store: Mapped[MerchantStore | None] = relationship()  # 入驻门店（D-224）


class NearbyOrder(Base):
    __tablename__ = "nearby_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("nearby_shop.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    amount_fen: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10), default="unpaid")  # rules.ORDER_STATUS
    pay_no: Mapped[str] = mapped_column(String(32), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    shop: Mapped[NearbyShop] = relationship()


class NearbyReview(Base):
    __tablename__ = "nearby_review"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("nearby_shop.id"), index=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("nearby_order.id"), unique=True)  # 一笔买单评一次
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    rating: Mapped[int] = mapped_column(Integer)
    body: Mapped[str] = mapped_column(Text)
    photo_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    thumb_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    # 商家回复（D-224，和 shop_review 一样）：入驻门店的店长在商户端「点评」里回，AI 店长拟的先存 draft
    reply: Mapped[str] = mapped_column(String(300), default="")
    reply_at: Mapped[datetime | None] = mapped_column(DateTime)
    reply_by: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))
    draft: Mapped[str] = mapped_column(String(300), default="")
    draft_at: Mapped[datetime | None] = mapped_column(DateTime)
    author: Mapped[Resident] = relationship()
    order: Mapped[NearbyOrder] = relationship()
    shop: Mapped[NearbyShop] = relationship()
