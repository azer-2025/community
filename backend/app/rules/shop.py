"""AI 店长 · 销售数据导入规则（docs/rules/shop.md，依据 docs/shop-data.md 第 3 节）：格式、各格式的列名、跳过的行、大小。"""

FORMATS = {"meituan": "美团收银", "pospal": "银豹", "template": "标准模板"}

# 平台字段 → (名称, 必填, {格式: 文件里可能的列名})
FIELDS = {
    "date": ("日期", False, {"template": ("日期",)}),
    "name": ("商品名称", True, {"meituan": ("名称", "菜品名称"), "pospal": ("商品名称",), "template": ("商品名称",)}),
    "code": ("条码", False, {"pospal": ("条码", "货号"), "template": ("条码",)}),
    "category": ("分类", False, {"meituan": ("分类",), "pospal": ("大类", "小类"), "template": ("分类",)}),
    "quantity": ("销量", True, {"meituan": ("销量",), "pospal": ("销售数量",), "template": ("销量",)}),
    "amount": ("销售金额", True, {"meituan": ("金额",), "pospal": ("销售总额",), "template": ("销售金额",)}),
    "price": ("单价", False, {"pospal": ("单价",), "template": ("单价",)}),
    "stock": ("库存", False, {"pospal": ("现有库存",), "template": ("库存",)}),
}

SKIP_NAMES = ("合计", "小计", "总计")  # 商品名称是这些的行跳过
HEADER_SEARCH_ROWS = 10  # 表头上面可能有标题行、查询条件行：在前 10 行里找表头
IMPORT_MAX_MB = 5
IMPORT_MAX_ROWS = 5000

# 周边好店订单（docs/rules/shop.md「订单」几节）：居民在居民端下单，商户在商户端接单
ORDER_STATUS = {"new": "待接单", "making": "备货中", "ready": "已备好", "done": "已完成", "cancelled": "已取消"}
ORDER_OPEN = ("new", "making", "ready")  # 进行中，商户端「进行中」一栏
ORDER_MODES = {"pickup": "到店自提", "delivery": "送货上门"}
# 商户的操作 → (按钮名, 从哪些状态, 变成)
MERCHANT_ACTIONS = {
    "accept": ("接单", ("new",), "making"),
    "ready": ("备好了", ("making",), "ready"),
    "done": ("完成", ("ready",), "done"),
    "cancel": ("取消订单", ("new", "making"), "cancelled"),
}
RESIDENT_CANCEL_FROM = ("new",)  # 居民自己能取消的状态：商户接单以后要找商户取消
ORDER_LINES_MAX = 20  # 一单最多几种商品
ORDER_QTY_MAX = 99  # 每种最多几件
ORDER_NOTE_MAX = 60  # 备注字数
CANCEL_REASON_MAX = 60  # 取消原因字数

# 销售数据来源：导入的三种格式 + 商户端手工录入（B5-51）
# 收款流水（docs/rules/shop.md「收款流水」）：第三方平台导出的一笔一行的账单。没有商品，只按天算营业额、笔数，
# 按小时算单数（排班建议用）。各平台还没开放接口，商户在「技能」里开了这个平台，就从平台后台导出账单上传。
LEDGERS = {"eleme": "饿了么", "pay": "收钱码账单"}
# 流水字段 → (名称, 必填, {格式: 文件里可能的列名})
LEDGER_FIELDS = {
    "time": ("时间", True, {"eleme": ("下单时间",), "pay": ("交易时间", "交易创建时间", "付款时间")}),
    "amount": (
        "金额",
        True,
        {
            "eleme": ("商家实收", "实收金额", "顾客实付", "订单金额"),
            "pay": ("金额(元)", "金额（元）", "金额", "订单金额"),
        },
    ),
    "direction": ("收/支", False, {"pay": ("收/支",)}),
    "status": ("状态", False, {"eleme": ("订单状态",), "pay": ("当前状态", "交易状态")}),
}
LEDGER_HEADER_ROWS = 30  # 微信、支付宝的账单表头上面有十几行说明：在前 30 行里找
LEDGER_INCOME = "收入"  # 有「收/支」列的只算这一种
LEDGER_SKIP = ("退款", "关闭", "失败", "取消", "未支付", "无效")  # 状态里有这些字的不算

SOURCES = {**FORMATS, **LEDGERS, "manual": "手工录入"}
MANUAL_ITEMS_MAX = 30  # 手工录一天最多几种商品
MANUAL_DAYS_BACK = 31  # 最多补录多少天以前的
MANUAL_REVENUE_MAX = 1_000_000  # 一天营业额最多填多少元，防止多打几个 0

# 经营报告（docs/rules/shop.md「经营报告」）：日报、周报、月报
REPORT_KINDS = {"day": "日报", "week": "周报", "month": "月报"}
REPORT_TOP = 5  # 爆品前几名
TREND_DAYS = 14  # 日报页趋势图看最近几天
PUSH_HOUR = 8  # 每天几点推日报（北京时间）；周一另推上周周报，每月 1 号另推上月月报

# 爆品与滞销（按周，docs/rules/shop.md「爆品与滞销」）
SLOW_RATIO = 0.3  # 本周销量低于在售商品平均周销量的这个比例算滞销，没卖出去的也算

# 补货建议（docs/rules/shop.md「补货建议」）
RESTOCK_SALES_DAYS = 7  # 按最近几天的日均销量算
RESTOCK_COVER_DAYS = 3  # 估计剩下的库存撑不过几天就建议补
RESTOCK_TARGET_DAYS = 7  # 补到够卖几天
STOCK_FRESH_DAYS = 14  # 多少天以内的库存数才用，再早的不算有库存数据

# 排班建议（docs/rules/shop.md「排班建议」）：按最近几周每小时的单数，一人一小时接待得过来几单
STAFF_WEEKS = 4
STAFF_CAPACITY = {"餐饮": 20, "便利店": 25, "生鲜": 15, "烘焙": 15, "理发美容": 2, "洗衣": 8, "其他": 12}

# 评价（docs/rules/shop.md「评价」，D-217）
REVIEW_STARS = (1, 5)  # 几星到几星
REVIEW_DAYS = 7  # 完成后几天内能评
REVIEW_TEXT_MAX = 200  # 居民写的话
REPLY_MAX = 300  # 商户的回复
LOW_STARS = 3  # 几星及以下算差评
REVIEW_LIST_DAYS = 30  # 智能体、商户端默认看最近几天的评价
# 入驻门店的评价有两处来（D-224）：周边好店线上下单的（shop_review）、附近店铺页到店买单的（nearby_review）
REVIEW_SOURCES = {
    "shop": "线上下单",
    "nearby": "到店买单",
}

# 和 AI 店长对话、店内通知（docs/rules/shop.md「AI 店长」，D-217）
CHAT_KEEP_TURNS = 8  # 一段对话留最近几句商户的话（连同中间的工具调用和答复）
NOTICE_MAX = 200  # 店内通知字数
CHAT_PHOTO_MAX_MB = 10  # 发给 AI 店长的图片、拍的商品照片多大
CHAT_IMAGE_NOTE_MAX = 800  # 看图模型说的「图里有什么」最多几个字（随这句话一起交给 AI 店长）
VOICE_MAX_MB = 5  # 一段语音多大（手机录一分钟左右）
FEEDBACK_REASONS = ("数不对", "没听懂我的话", "太啰嗦", "该做的没做", "其他")  # 点「回答不对」时选的原因
FEEDBACK_TEXT_MAX = 200
# 商户的反馈（docs/rules/shop.md「商户反馈」）：哪种 → 名称
FEEDBACK_KINDS = {"answer": "AI 店长的答复", "app": "帮助与反馈"}
APP_FEEDBACK_TAGS = ("用不明白", "出错了", "想要新功能", "投诉建议")  # 「帮助与反馈」里选的
APP_FEEDBACK_MAX = 500

# 商品管理（docs/rules/shop.md「商品管理」，D-218）
PRODUCT_NAME_MAX = 40  # 商品名字数
PRODUCT_CATEGORY_MAX = 20  # 分类字数
PRODUCT_DESCRIPTION_MAX = 1000  # 社区优选详情页的详情描述字数
PRODUCT_GALLERY_MAX = 6  # 封面之外最多再放几张轮播图
PRICE_MAX_FEN = 999_900  # 单价最多 9999 元

# 优惠券（docs/rules/shop.md「优惠券」，D-219）：商户自己出钱的满减券，居民在周边好店领、下单自动用
COUPON_STATUS = {"active": "发放中", "stopped": "已停发"}  # 存的状态
COUPON_SHOWN = {"pending": "未开始", "ended": "已结束", "full": "已领完"}  # 发放中的券按日期、张数显示成这几种
COUPON_CUT_MAX_FEN = 10_000  # 一张最多减 100 元
COUPON_TOTAL_MAX = 1000  # 一种券最多发多少张
COUPON_DAYS_MAX = 60  # 从开始到截止最多几天
COUPON_ACTIVE_MAX = 10  # 一个商户同时在发的券最多几种
COUPON_PER_RESIDENT = 1  # 一种券每人领几张
PAY_MIN_FEN = 1  # 用券后至少付 0.01 元

# 社区动态与回复（docs/rules/shop.md「社区动态与回复」，D-220）：入驻门店在邻里社区以门店身份发帖、回复评论
STORE_POSTS_PER_DAY = 3  # 每家门店每天最多发几条

# 预约排号（docs/rules/shop.md「预约排号」，D-222）：门店开了排号，居民当天在店铺页取号；开了预约，居民约哪天几点到店
QUEUE_STATUS = {"waiting": "等叫号", "called": "叫到了", "served": "已到店", "skipped": "过号", "cancelled": "不排了"}
QUEUE_OPEN = ("waiting", "called")  # 还在排的
# 商户对排号的操作 → (按钮名, 从哪些状态, 变成)
QUEUE_ACTIONS = {
    "call": ("叫号", ("waiting",), "called"),
    "serve": ("到店了", ("waiting", "called"), "served"),
    "skip": ("过号", ("waiting", "called"), "skipped"),
}
BOOKING_STATUS = {"booked": "已预约", "arrived": "已到店", "no_show": "没来", "cancelled": "已取消"}
# 商户对预约的操作 → (按钮名, 从哪些状态, 变成)
BOOKING_ACTIONS = {
    "arrive": ("到店了", ("booked",), "arrived"),
    "no_show": ("没来", ("booked",), "no_show"),
    "cancel": ("取消预约", ("booked",), "cancelled"),
}
BOOKING_ON_DAY = ("arrive", "no_show")  # 到了预约那天（或之后）才能点的操作
BOOK_DAYS = 7  # 能约今天起几天（含今天）
SLOT_MINUTES = (15, 30, 60)  # 预约一格多长可选
SLOT_CAPACITY_MAX = 10  # 一格最多约几位
BOOK_NOTE_MAX = 60  # 预约备注、商户取消原因的字数

# 居民收到的消息（docs/rules/shop.md「居民收到的消息」，D-229）：商户那边办了跟居民有关的事，居民端「消息」里收到一条站内信
# 事 → 什么时候发
RESIDENT_NOTICES = {
    "order_accept": "商户接单",
    "order_ready": "商户点「备好了」：到店自提的是可以来取了，送货上门的是出发去送了",
    "order_cancel": "商户取消订单，带上取消原因",
    "queue_call": "商户叫到这个号",
    "booking_cancel": "商户取消预约，带上取消原因",
    "booking_today": "预约当天早上 08:00，提醒今天几点去哪家店",
    "review_reply": "店长第一次回复居民的评价（线上下单、到店买单的都算；改回复不再发）",
    "content_push": "商户推送营销内容，收到推送的居民同时收到一条",
}
BOOKING_REMIND_AT = "08:00"  # 预约当天几点提醒（北京时间）

# ---------- 线上支付、对账、结算（docs/rules/shop.md「钱」几节，D-235） ----------
# 收银方式：门店自己在商户端开关。offline 到店自提时付、送到时付（一期做法，默认）；online 居民下单就线上付，
# 付过了商户才接单。门店没开线上支付就一直走线下，不影响老单子。
PAY_MODES = {"offline": "线下付（取货/送达时付）", "online": "线上付（下单即付）"}
PAY_MODE_DEFAULT = "offline"

# 订单的收取状态（只在线上支付的门店有意义；线下付一直是 none）
# none 不用线上收 / unpaid 待付款 / paid 已收款 / refunded 已退款
ORDER_PAY_STATUS = {
    "none": "线下付",
    "unpaid": "待付款",
    "paid": "已收款",
    "refunded": "已退款",
}

# 平台佣金：按门店实收的百分比，单位是一万分之（bp，basis point）。300 = 3%
# 只对线上收的钱抽，线下付的不抽（平台拿不到那笔钱）。费率在门店上可单独设，没设就用这个默认值。
COMMISSION_BP_DEFAULT = 300
COMMISSION_BP_MAX = 2000  # 最多抽 20%，防止设错把商户抽干

# 结算单（商户到账）：一张结算单 = 某家门店某一段时间的线上收款扣掉佣金、退款后应打给商户的钱
# calc 待确认 / confirmed 商户已确认 / paying 打款中 / paid 已打款 / void 已作废
SETTLEMENT_STATUS = {
    "calc": "待确认",
    "confirmed": "已确认",
    "paying": "打款中",
    "paid": "已打款",
    "void": "已作废",
}
# 结算周期：按天结、按周结（周一到周日）、按月结（自然月）。门店上选，默认按天。
SETTLE_CYCLES = {"day": "按天结", "week": "按周结", "month": "按月结"}
SETTLE_CYCLE_DEFAULT = "day"
SETTLE_MIN_FEN = 100  # 应结金额不到 1 元先攒着，下期一起结（省的每笔都打款）
SETTLE_HOLD_DAYS = 1  # 订单完成后压几天再结（留给退款、纠纷），默认压到第二天

# 对账（docs/rules/shop.md「对账」）：一张对账单 = 某家门店某一天，平台账（订单实收）和支付渠道流水比
# ok 对上了 / diff 有差异待处理
RECON_STATUS = {
    "ok": "已对平",
    "diff": "有差异",
}
RECON_DIFF_FEN = 1  # 差 1 分就算对不上，要把差在哪说清楚

# 实时同步（docs/rules/shop.md「实时同步」）：商户端和居民端订阅商品、订单、评价、排号、预约、门店的变化
LIVE_KINDS = {
    "product": "商品",
    "order": "订单",
    "review": "评价",
    "queue": "排号",
    "booking": "预约",
    "store": "门店",
}
LIVE_FALLBACK_SECONDS = 30  # SSE 断开时每 30 秒重新拉一次核对
# 社区优选商品详情（docs/rules/shop.md「社区商品详情」）：实时订单、邻居点评只展示近期和有限条数
STOREFRONT_RECENT_DAYS = 7  # 实时订单看最近 7 天
STOREFRONT_RECENT_ORDERS = 10  # 最多列 10 条
STOREFRONT_REVIEWS = 10  # 邻居点评最多列 10 条
STOREFRONT_REVIEW_DAYS = 365  # 只看最近一年的评价（和店铺页的评价展示一样）
