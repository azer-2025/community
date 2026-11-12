"""物业缴费规则（docs/rules/bills.md，D-107、D-130）：费用类型、账单状态、计费周期、账单导入。"""

# 一期能导入的费用类型：都按房屋收。车位管理费按车位收、和房屋对不上，一期不做（docs/survey/property-billing.md）
FEE_TYPES = ["物业服务费", "公摊水电"]

BILL_STATUS = {"unpaid": "待缴", "paid": "已缴"}
# 怎么缴的：居民在公众号里缴（A3-52）/ 在物业前台交了、财务导入或标记（D-107）
PAID_VIA = {"online": "线上", "counter": "前台"}

# 一笔账单的计费周期最长几个月（物业按年出账单，D-130）
PERIOD_MAX_MONTHS = 12
# 一笔账单金额上限（元）：防止多打一个 0
AMOUNT_MAX_YUAN = 50000
