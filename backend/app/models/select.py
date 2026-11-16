"""社区优选（A，D-146）：优选商品（select_product，每日优选和节日礼盒）、产地溯源（select_origin）、
预订订单（select_order）、邻居发起的拼团接龙（select_group）和接龙的人（select_join）。

规则见 docs/rules/select.md。商品由社区运营后台上架（待做），现在只有演示数据。一期不接线上支付，取货时付。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class SelectProduct(Base):
    __tablename__ = "select_product"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), index=True)  # daily 每日优选 / gift 节日礼盒
    name: Mapped[str] = mapped_column(String(40))
    emoji: Mapped[str] = mapped_column(String(8))  # 商品大图用 emoji 方块
    color: Mapped[str] = mapped_column(String(10))  # 方块底色
    category: Mapped[str] = mapped_column(String(10), default="")  # 每日优选：rules.CATEGORIES 的键
    festival: Mapped[str] = mapped_column(String(10), default="")  # 节日礼盒：rules.FESTIVALS 的键
    spec: Mapped[str] = mapped_column(String(40))  # 规格，如「约 500g / 份」
    intro: Mapped[str] = mapped_column(Text, default="")
    contents: Mapped[list] = mapped_column(JSON, default=list)  # 礼盒里有什么
    price_fen: Mapped[int] = mapped_column(Integer)
    orig_fen: Mapped[int] = mapped_column(Integer)  # 原价（划线价）
    stock: Mapped[int] = mapped_column(Integer)  # 每日优选：每批限量；礼盒：一共多少盒
    ways: Mapped[list] = mapped_column(JSON, default=list)  # rules.WAYS 的键；每日优选只能自提
    cutoff_at: Mapped[datetime | None] = mapped_column(DateTime)  # 礼盒预订截止；每日优选按 rules.CUTOFF_HOUR 每天截
    ship_on: Mapped[date | None] = mapped_column(Date)  # 礼盒哪天到（自提或送货）
    sort: Mapped[int] = mapped_column(Integer, default=0)
    on_sale: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SelectOrigin(Base):
    """一样商品的产地溯源：产地、基地 / 农户、采摘或出厂日期、检测报告、溯源时间轴。"""

    __tablename__ = "select_origin"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("select_product.id"), unique=True)
    place: Mapped[str] = mapped_column(String(40))  # 产地，如「湖北 洪湖」
    farm: Mapped[str] = mapped_column(String(40))  # 基地 / 厂家
    farmer: Mapped[str] = mapped_column(String(40), default="")  # 农户 / 负责人
    story: Mapped[str] = mapped_column(Text, default="")
    made_kind: Mapped[str] = mapped_column(String(10), default="采摘")  # 采摘 / 出厂 / 屠宰 / 收获
    made_on: Mapped[date] = mapped_column(Date)
    lab: Mapped[str] = mapped_column(String(40))  # 检测机构
    report_no: Mapped[str] = mapped_column(String(30))
    checks: Mapped[list] = mapped_column(JSON, default=list)  # [{"item": "农药残留", "result": "未检出"}]
    verdict: Mapped[str] = mapped_column(String(40))  # 检测结论
    steps: Mapped[list] = mapped_column(JSON, default=list)  # [{"step": "采摘", "at": ISO, "text": "..."}]


class SelectOrder(Base):
    __tablename__ = "select_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("select_product.id"), index=True)
    qty: Mapped[int] = mapped_column(Integer)
    price_fen: Mapped[int] = mapped_column(Integer)  # 下单时的单价
    way: Mapped[str] = mapped_column(String(10), default="pickup")  # rules.WAYS 的键
    place: Mapped[str] = mapped_column(String(60))  # 自提点，或送货上门的门牌
    cutoff_at: Mapped[datetime] = mapped_column(DateTime)  # 这一单的截单时间，过了不能取消
    pickup_on: Mapped[date] = mapped_column(Date, index=True)  # 哪天取 / 哪天送
    status: Mapped[str] = mapped_column(String(10), default="booked")  # rules.ORDER_STATUSES 的键
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SelectGroup(Base):
    __tablename__ = "select_group"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 发起人（团长）
    title: Mapped[str] = mapped_column(String(60))
    emoji: Mapped[str] = mapped_column(String(8), default="🛒")
    price_fen: Mapped[int] = mapped_column(Integer)
    unit: Mapped[str] = mapped_column(String(10), default="份")
    target: Mapped[int] = mapped_column(Integer)  # 成团人数
    deadline: Mapped[datetime] = mapped_column(DateTime, index=True)
    intro: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SelectJoin(Base):
    __tablename__ = "select_join"
    __table_args__ = (UniqueConstraint("group_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("select_group.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    qty: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)  # 接龙顺序按这个排；撤回后再接排到最后
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime)
