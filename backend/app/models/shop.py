"""AI 店长：商品、销售、库存、按小时的订单数（B，docs/shop-data.md）。

销售数据由商户从收银系统导出上传（B2-56）：一份文件 = 一个统计期（ShopSalesPeriod），不是每天一行；日报要按天出就按天导出。
营业额用营业概况 / 收银汇总的实收，商品排行用商品报表的金额，两者不混算（docs/shop-data.md 第 2 节）。
几家收银系统都没有进店人数，排班建议用按小时的订单数代替客流（ShopHourlyOrders）。金额一律用分。
"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class ShopProduct(Base):
    """商品：导入时按「门店 + 条码」或「门店 + 名称」认同一个商品。"""

    __tablename__ = "shop_product"
    __table_args__ = (UniqueConstraint("store_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    barcode: Mapped[str] = mapped_column(String(40), default="")
    category: Mapped[str] = mapped_column(String(40), default="")
    price_fen: Mapped[int | None] = mapped_column(Integer)  # 单价
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # 商户停售的不再出现在建议里


class ShopSalesPeriod(Base):
    """一次上传的销售数据：哪家门店、哪几天、从哪种格式导入。"""

    __tablename__ = "shop_sales_period"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    source: Mapped[str] = mapped_column(
        String(20)
    )  # meituan 美团收银 / pospal 银豹 / template 标准模板 / manual 手工录入
    file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 上传的原文件，手工录入为空
    revenue_fen: Mapped[int | None] = mapped_column(Integer)  # 实收（营业概况 / 收银汇总），文件里没有为空
    orders: Mapped[int | None] = mapped_column(Integer)  # 订单笔数
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sales: Mapped[list["ShopSale"]] = relationship(cascade="all, delete-orphan")


class ShopSale(Base):
    """一个统计期里一个商品卖了多少。"""

    __tablename__ = "shop_sale"
    id: Mapped[int] = mapped_column(primary_key=True)
    period_id: Mapped[int] = mapped_column(ForeignKey("shop_sales_period.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("shop_product.id"), index=True)
    quantity: Mapped[int] = mapped_column(Integer)  # 销量
    amount_fen: Mapped[int] = mapped_column(Integer)  # 销售金额（商品报表口径）
    product: Mapped[ShopProduct] = relationship()


class ShopStock(Base):
    """库存快照：导入的「现有库存」或商户手工盘点，按日期留历史。只有带库存数据的商户才有补货建议（B4-47）。"""

    __tablename__ = "shop_stock"
    __table_args__ = (UniqueConstraint("product_id", "on_date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("shop_product.id"), index=True)
    on_date: Mapped[date] = mapped_column(Date)
    quantity: Mapped[int] = mapped_column(Integer)
    period_id: Mapped[int | None] = mapped_column(ForeignKey("shop_sales_period.id"))  # 从哪次导入来，手工录入为空


class ShopHourlyOrders(Base):
    """按小时的订单数和金额，代替客流（排班建议 B4-48），来自订单明细 / 销售单据里的下单时间。"""

    __tablename__ = "shop_hourly_orders"
    __table_args__ = (UniqueConstraint("store_id", "on_date", "hour"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    on_date: Mapped[date] = mapped_column(Date)
    hour: Mapped[int] = mapped_column(Integer)  # 0～23，北京时间
    orders: Mapped[int] = mapped_column(Integer)
    amount_fen: Mapped[int] = mapped_column(Integer, default=0)
