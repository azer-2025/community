"""家庭账本规则（docs/rules/ledger.md，D-131）：收支分类、拍小票、导入微信 / 支付宝账单、月度分析与节省建议。"""

# 一笔是支出还是收入
KINDS = {"expense": "支出", "income": "收入"}

# 支出分类，顺序就是页面上的顺序
EXPENSE_CATEGORIES = {
    "food": "餐饮",
    "grocery": "买菜",
    "daily": "日用",
    "transport": "交通",
    "housing": "住房物业",
    "utility": "水电燃气",
    "medical": "医疗",
    "education": "教育",
    "fun": "娱乐",
    "clothing": "服饰",
    "gift": "人情",
    "other": "其他",
}
INCOME_CATEGORIES = {
    "salary": "工资",
    "pension": "退休金",
    "bonus": "奖金红包",
    "refund": "退款",
    "other_income": "其他收入",
}
CATEGORIES = {**EXPENSE_CATEGORIES, **INCOME_CATEGORIES}

# 一笔从哪来
SOURCES = {"manual": "手工记", "receipt": "拍小票", "import": "导入账单"}

# 记一笔
AMOUNT_MAX_FEN = 10_000_000  # 单笔不超过 10 万元
MERCHANT_MAX = 40  # 商家名不超过几个字
NOTE_MAX = 60  # 备注不超过几个字
BACKDATE_DAYS = 366  # 最早记到一年前

# 拍小票：照片认完就删，只留识别结果
RECEIPT_PHOTO_MAX_MB = 10

# 导入账单（CSV）
IMPORT_MAX_KB = 2048
IMPORT_ROWS_MAX = 3000
# 表头叫法：微信「账单明细」和支付宝「交易明细」导出的 CSV 都认
IMPORT_COLUMNS = {
    "time": ("交易时间", "交易创建时间", "付款时间"),
    "direction": ("收/支",),
    "amount": ("金额(元)", "金额（元）", "金额"),
    "merchant": ("交易对方",),
    "goods": ("商品", "商品说明", "商品名称"),
    "category": ("交易分类",),
    "status": ("当前状态", "交易状态"),
    "trade_no": ("交易单号", "交易订单号", "交易号"),
}
IMPORT_SKIP_STATUS = ("退款", "关闭", "失败")  # 状态里带这几个字的不导入
# 支付宝的「交易分类」直接对上；对不上的、微信的按商家和商品名里的字认（IMPORT_KEYWORDS），都认不出算「其他」
ALIPAY_CATEGORIES = {
    "餐饮美食": "food",
    "日用百货": "daily",
    "超市": "grocery",
    "交通出行": "transport",
    "爱车养车": "transport",
    "住房物业": "housing",
    "充值缴费": "utility",
    "医疗健康": "medical",
    "教育培训": "education",
    "文化休闲": "fun",
    "运动户外": "fun",
    "服饰装扮": "clothing",
    "美容美发": "daily",
    "红包": "gift",
}
IMPORT_KEYWORDS = {
    "food": ("餐", "饭", "面馆", "咖啡", "奶茶", "美团外卖", "饿了么", "烧烤", "早点"),
    "grocery": ("菜", "生鲜", "超市", "水果", "肉"),
    "transport": ("滴滴", "地铁", "公交", "加油", "停车", "铁路", "高铁", "出行"),
    "housing": ("物业", "房租"),
    "utility": ("电费", "水费", "燃气", "电网", "话费", "宽带"),
    "medical": ("药", "医院", "诊所", "体检"),
    "education": ("学", "培训", "书店", "教育"),
    "fun": ("电影", "游戏", "会员", "门票"),
    "clothing": ("服装", "服饰", "鞋", "优衣库"),
    "gift": ("红包", "礼"),
}

# 月度分析与节省建议
ADVICE_TIPS = 3  # 大模型给几条建议
ADVICE_MIN_ENTRIES = 3  # 本月至少记了几笔支出才给建议
