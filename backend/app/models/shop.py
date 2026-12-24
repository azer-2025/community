"""AI 店长：商品、销售、库存、按小时的订单数（B，docs/shop-data.md）。

销售数据由商户从收银系统导出上传（B2-56）：一份文件 = 一个统计期（ShopSalesPeriod），不是每天一行；日报要按天出就按天导出。
营业额用营业概况 / 收银汇总的实收，商品排行用商品报表的金额，两者不混算（docs/shop-data.md 第 2 节）。
几家收银系统都没有进店人数，排班建议用按小时的订单数代替客流（ShopHourlyOrders）。金额一律用分。
居民在居民端「周边好店」下的单是 ShopOrder（docs/rules/shop.md「订单状态」），商户在商户端接单。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident
from .merchant import Merchant, MerchantStore, MerchantUser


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
    # 商品照片（D-225）：商户拍的，存在 hys-shop 桶，大图、缩略图；没拍过为空
    photo_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    thumb_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    # 社区优选详情页：详情描述、轮播图（封面之外的照片，每张存大图和缩略图编号）
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    gallery: Mapped[list] = mapped_column(JSON, default=list, server_default="[]")


class ShopSalesPeriod(Base):
    """一次上传的销售数据：哪家门店、哪几天、从哪种格式导入。"""

    __tablename__ = "shop_sales_period"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    source: Mapped[str] = mapped_column(
        String(20)
    )  # rules/shop.py 的 SOURCES：meituan 美团收银 / pospal 银豹 / template 标准模板 / eleme 饿了么 / pay 收钱码账单 / manual 手工录入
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
    __table_args__ = (UniqueConstraint("store_id", "on_date", "hour", "source"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    on_date: Mapped[date] = mapped_column(Date)
    hour: Mapped[int] = mapped_column(Integer)  # 0～23，北京时间
    orders: Mapped[int] = mapped_column(Integer)
    amount_fen: Mapped[int] = mapped_column(Integer, default=0)
    # 从哪导入的：收款流水是 eleme / pay（同一天同一个来源再导覆盖）；演示数据、老数据是空
    source: Mapped[str] = mapped_column(String(10), default="", server_default="")


class ShopOrder(Base):
    """居民在周边好店下的一单：一家门店、到店自提或送货上门。状态取值见 rules/shop.py 的 ORDER_STATUS。"""

    __tablename__ = "shop_order"
    __table_args__ = (UniqueConstraint("store_id", "day", "day_no"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)  # 下单的北京日期
    day_no: Mapped[int] = mapped_column(Integer)  # 这家门店当天第几单，从 1 起，取货时报号
    mode: Mapped[str] = mapped_column(String(10))  # pickup 到店自提 / delivery 送货上门
    status: Mapped[str] = mapped_column(String(10), default="new", index=True)
    total_fen: Mapped[int] = mapped_column(Integer)
    note: Mapped[str] = mapped_column(String(60), default="")
    cancel_reason: Mapped[str] = mapped_column(String(60), default="")
    cancelled_by: Mapped[str] = mapped_column(String(10), default="")  # resident 居民 / merchant 商户
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime)
    ready_at: Mapped[datetime | None] = mapped_column(DateTime)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    # 用了哪张券、减了多少（D-219）。取消了也留着记录；券算不算用掉看有没有没取消的单用着它
    coupon_claim_id: Mapped[int | None] = mapped_column(ForeignKey("shop_coupon_claim.id"), index=True)
    discount_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # 线上支付（D-235，docs/rules/shop.md「线上支付」）：只有门店开了线上支付才有支付单；pay_status 见 rules.ORDER_PAY_STATUS
    pay_status: Mapped[str] = mapped_column(String(10), default="none", server_default="none", index=True)
    pay_no: Mapped[str] = mapped_column(String(32), default="", server_default="")  # 支付单号 pay_order.no
    paid_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # 线上实收（付过的钱）
    refunded_fen: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # 已退给居民的钱
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    # 结算归属：哪张结算单把这单的钱算进去了（空 = 还没结）。商户取消、退款的不进结算
    settlement_id: Mapped[int | None] = mapped_column(ForeignKey("shop_settlement.id"), index=True)
    items: Mapped[list["ShopOrderItem"]] = relationship(cascade="all, delete-orphan", order_by="ShopOrderItem.id")
    store: Mapped[MerchantStore] = relationship()
    resident: Mapped[Resident] = relationship()
    claim: Mapped["ShopCouponClaim | None"] = relationship()

    @property
    def pay_fen(self) -> int:
        """实付 = 商品金额 − 券"""
        return self.total_fen - self.discount_fen


class ShopOrderItem(Base):
    """订单里的一种商品：名称和单价按下单时记下，商户后来改价、改名不影响。"""

    __tablename__ = "shop_order_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("shop_order.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("shop_product.id"))
    name: Mapped[str] = mapped_column(String(80))
    price_fen: Mapped[int] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)


class ShopReport(Base):
    """推给店长的经营报告（B3-55）：每天 8 点推前一天的日报，周一另推上周周报，每月 1 号另推上月月报。
    一个商户一份（全部门店加总，data 里有每家门店的数），同一种报告同一个开始日期只推一次。"""

    __tablename__ = "shop_report"
    __table_args__ = (UniqueConstraint("merchant_id", "kind", "start_date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # day / week / month，见 rules/shop.py 的 REPORT_KINDS
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    text: Mapped[str] = mapped_column(Text)  # 推送的那段话
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)  # 生成时的数，页面画图用
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)


class ShopReview(Base):
    """居民对一单的评价（D-217）：已完成的单 7 天内可以评一次，1～5 星加一句话。
    商户回复一次（可以改）；AI 店长拟的回复先存在 draft，商户点确认才变成 reply 给居民看。"""

    __tablename__ = "shop_review"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("shop_order.id"), unique=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    stars: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    reply: Mapped[str] = mapped_column(String(300), default="")
    reply_at: Mapped[datetime | None] = mapped_column(DateTime)
    reply_by: Mapped[int | None] = mapped_column(ForeignKey("merchant_user.id"))
    draft: Mapped[str] = mapped_column(String(300), default="")  # AI 店长拟的回复，还没确认
    draft_at: Mapped[datetime | None] = mapped_column(DateTime)
    order: Mapped[ShopOrder] = relationship()
    store: Mapped[MerchantStore] = relationship()


class ShopChat(Base):
    """和 AI 店长的一段对话（D-217）：完整的消息（含工具调用和结果，不含系统提示词），下一句接着用。只有本人能接着说。"""

    __tablename__ = "shop_chat"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_user_id: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"), index=True)
    messages: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MerchantFeedback(Base):
    """商户的反馈（D-225）：对 AI 店长一次答复点「有帮助」「回答不对」（kind=answer，带对话、追踪号、那次答复），
    或在「设置 → 帮助与反馈」里写的（kind=app）。回答不对的和帮助与反馈，运营端反馈工单从内部接口拉过去处理。"""

    __tablename__ = "merchant_feedback"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))  # rules/shop.py 的 FEEDBACK_KINDS
    merchant_user_id: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"), index=True)
    chat_id: Mapped[int | None] = mapped_column(ForeignKey("shop_chat.id"), index=True)
    trace_id: Mapped[str] = mapped_column(String(64), default="")
    good: Mapped[bool] = mapped_column(Boolean, default=False)  # 有帮助；回答不对、帮助与反馈都是 False
    reason: Mapped[str] = mapped_column(String(20), default="")  # FEEDBACK_REASONS 或 APP_FEEDBACK_TAGS
    text: Mapped[str] = mapped_column(String(500), default="")  # 商户写的话
    reply: Mapped[str] = mapped_column(Text, default="")  # 那次答复的原文
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    user: Mapped[MerchantUser] = relationship()


class ShopNotice(Base):
    """店长发给店员的店内通知（D-217）：AI 店长写草稿（draft），店长点发送才发（sent），店员在商户端抽屉里看。
    store_id 为空 = 发给全部门店的店员。"""

    __tablename__ = "shop_notice"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))
    text: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(10), default="draft")  # draft 草稿 / sent 已发送
    created_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    store: Mapped[MerchantStore | None] = relationship()


class ShopCoupon(Base):
    """商户发的一种满减券（D-219，docs/rules/shop.md「优惠券」）：钱由商户出。threshold_fen 为 0 是无门槛券。
    store_id 为空 = 这个商户的全部门店都能用。状态只存发放中 / 已停发，过了截止日、领完是按日期和张数算的。"""

    __tablename__ = "shop_coupon"
    id: Mapped[int] = mapped_column(primary_key=True)
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int | None] = mapped_column(ForeignKey("merchant_store.id"))
    threshold_fen: Mapped[int] = mapped_column(Integer)
    cut_fen: Mapped[int] = mapped_column(Integer)
    total: Mapped[int] = mapped_column(Integer)  # 发多少张
    start_on: Mapped[date] = mapped_column(Date)  # 北京日期，含当天
    end_on: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="active")  # rules.COUPON_STATUS
    created_by: Mapped[int] = mapped_column(ForeignKey("merchant_user.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime)
    merchant: Mapped[Merchant] = relationship()
    store: Mapped[MerchantStore | None] = relationship()


class ShopCouponClaim(Base):
    """居民领到的一张券。用没用掉不另存：有没取消的订单挂着它（ShopOrder.coupon_claim_id）就是用掉了，订单取消自然退回。"""

    __tablename__ = "shop_coupon_claim"
    id: Mapped[int] = mapped_column(primary_key=True)
    coupon_id: Mapped[int] = mapped_column(ForeignKey("shop_coupon.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    claimed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    coupon: Mapped[ShopCoupon] = relationship()


class ShopRecon(Base):
    """收款对账单（D-235，docs/rules/shop.md「对账」）：一家门店一天一张，把平台账（线上付过的订单实收）和
    支付渠道流水对上：渠道流水按 pay_txn 那天合计，平台账按订单那天合计。差就是差在这，商户端要能看出来。
    只对线上收款的门店出；线下付的没有渠道流水，不对账。"""

    __tablename__ = "shop_recon"
    __table_args__ = (UniqueConstraint("store_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)  # 北京日期
    orders: Mapped[int] = mapped_column(Integer, default=0)  # 这天线上付过的单数
    orders_fen: Mapped[int] = mapped_column(Integer, default=0)  # 平台账：这些单的实收合计
    channel_fen: Mapped[int] = mapped_column(Integer, default=0)  # 支付渠道：这些单的到账流水合计
    refund_fen: Mapped[int] = mapped_column(Integer, default=0)  # 这天退掉的钱（渠道侧）
    status: Mapped[str] = mapped_column(String(10), default="ok")  # rules.RECON_STATUS
    note: Mapped[str] = mapped_column(String(200), default="")  # 差在哪、什么时候核的
    checked_at: Mapped[datetime | None] = mapped_column(DateTime)  # 商户点了「已核对」的时间
    check_note: Mapped[str] = mapped_column(String(200), default="", server_default="")  # 商户核对时写的话
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    store: Mapped[MerchantStore] = relationship()


class ShopSettlement(Base):
    """商户结算单（D-235，docs/rules/shop.md「结算」）：一家门店一个结算周期一张，线上收的钱扣佣金、
    扣退款后应打给商户的。商户点确认（金额有异议就说明），运营端打款后记回单号。
    明细不另建表：进了这张结算单的订单靠 ShopOrder.settlement_id 回查。"""

    __tablename__ = "shop_settlement"
    __table_args__ = (UniqueConstraint("store_id", "period"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(32), unique=True)  # 结算单号 JS-20261126-001
    merchant_id: Mapped[int] = mapped_column(ForeignKey("merchant.id"), index=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    period: Mapped[str] = mapped_column(String(20))  # 结算周期标识：2026-11-26 / 2026-W48 / 2026-11
    start_day: Mapped[date] = mapped_column(Date)
    end_day: Mapped[date] = mapped_column(Date)
    orders: Mapped[int] = mapped_column(Integer, default=0)  # 算进来的单数
    gross_fen: Mapped[int] = mapped_column(Integer, default=0)  # 线上实收合计
    refund_fen: Mapped[int] = mapped_column(Integer, default=0)  # 已退给居民的
    commission_fen: Mapped[int] = mapped_column(Integer, default=0)  # 平台佣金
    net_fen: Mapped[int] = mapped_column(Integer, default=0)  # 应打给商户 = 实收 − 退款 − 佣金
    status: Mapped[str] = mapped_column(String(10), default="calc", index=True)  # rules.SETTLEMENT_STATUS
    note: Mapped[str] = mapped_column(String(200), default="")  # 商户确认时的说明、打款备注
    pay_ref: Mapped[str] = mapped_column(String(64), default="")  # 打款回单号 / 转账流水号
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    store: Mapped[MerchantStore] = relationship()


class ShopBookingSetting(Base):
    """门店的排号、预约设置（D-222，docs/rules/shop.md「预约排号」）：一家门店一行，没有就是都没开。"""

    __tablename__ = "shop_booking_setting"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), unique=True)
    queue_on: Mapped[bool] = mapped_column(Boolean, default=False)  # 开了排号：居民在店铺页取号
    booking_on: Mapped[bool] = mapped_column(Boolean, default=False)  # 开了预约：居民约哪天几点
    slot_minutes: Mapped[int] = mapped_column(Integer, default=30)  # 预约一格多长（rules.SLOT_MINUTES）
    slot_capacity: Mapped[int] = mapped_column(Integer, default=1)  # 一格最多约几位
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ShopQueue(Base):
    """排号：居民当天在店铺页取的号，商户叫号、到店、过号。号码每家门店每天从 1 起。"""

    __tablename__ = "shop_queue"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    day: Mapped[date] = mapped_column(Date)  # 北京日期
    no: Mapped[int] = mapped_column(Integer)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="waiting")  # rules.QUEUE_STATUS
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    called_at: Mapped[datetime | None] = mapped_column(DateTime)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)  # 到店、过号、不排了的时间
    store: Mapped[MerchantStore] = relationship()
    resident: Mapped[Resident] = relationship()
    __table_args__ = (UniqueConstraint("store_id", "day", "no"),)


class ShopBooking(Base):
    """预约：居民约某天某个时段到店，商户标到店、没来，双方都能取消（商户取消要写原因）。"""

    __tablename__ = "shop_booking"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("merchant_store.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    day: Mapped[date] = mapped_column(Date)  # 北京日期
    slot: Mapped[str] = mapped_column(String(5))  # 「15:00」，这一格的开始时间
    note: Mapped[str] = mapped_column(String(60), default="")
    status: Mapped[str] = mapped_column(String(10), default="booked")  # rules.BOOKING_STATUS
    cancelled_by: Mapped[str] = mapped_column(String(10), default="")  # resident / merchant
    cancel_reason: Mapped[str] = mapped_column(String(60), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    store: Mapped[MerchantStore] = relationship()
    resident: Mapped[Resident] = relationship()
