"""家庭账本规则（docs/rules/ledger.md，D-131）：收支分类、拍小票、月度分析与节省建议。"""

# 一笔是支出还是收入
KINDS = {"expense": "支出", "income": "收入"}

# 供历史账目、旧客户端和月度分析使用的支出分类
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
SOURCES = {"manual": "手工记", "receipt": "拍小票", "import": "导入账单", "payment": "自动记账"}

# 记一笔
AMOUNT_MAX_FEN = 10_000_000  # 单笔不超过 10 万元
MERCHANT_MAX = 40  # 事项不超过几个字
NOTE_MAX = 60  # 备注不超过几个字
BACKDATE_DAYS = 366  # 最早记到一年前

# 拍小票：照片认完就删，只留识别结果
RECEIPT_PHOTO_MAX_MB = 10

IMPORT_REMOVED_MESSAGE = "账单导入已下线，请在生活记账里手动记一笔"

# 月度分析与节省建议
ADVICE_TIPS = 3  # 大模型给几条建议
ADVICE_MIN_ENTRIES = 3  # 本月至少记了几笔支出才给建议
