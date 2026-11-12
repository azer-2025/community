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
