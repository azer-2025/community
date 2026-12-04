"""营养菜谱规则（docs/rules/recipes.md，D-131）：家人饮食情况、冰箱食材、一周菜谱、采购清单。"""

# 家人的饮食情况：排菜谱时怎么照顾（写进给大模型的要求里）
CONDITIONS = {
    "hypertension": "高血压",
    "diabetes": "糖尿病",
    "lipid": "血脂高",
    "gout": "痛风",
    "child": "小孩",
    "elder": "老人",
    "pregnant": "孕期",
}
CONDITION_RULES = {
    "hypertension": "少盐，每人每天盐不超过 5 克，不用腌菜、咸菜、腊肉",
    "diabetes": "控糖，主食粗细搭配，不做甜汤甜点，少土豆粉条这类高淀粉菜",
    "lipid": "少油，不用动物内脏和肥肉，多蒸煮少油炸",
    "gout": "少嘌呤，不用动物内脏、浓肉汤、海鲜",
    "child": "营养均衡，有蛋有奶，少辣，鱼要去刺",
    "elder": "软烂好嚼，少辣少硬，鱼要去刺",
    "pregnant": "营养充足，不吃生冷，不用酒",
}

MEMBERS_MAX = 10  # 一户最多登记几位家人
NAME_MAX = 10  # 称呼不超过几个字
ALLERGY_MAX = 40  # 过敏、忌口不超过几个字

# 冰箱食材
FRIDGE_MAX = 60  # 最多记几样
FRIDGE_NAME_MAX = 20
FRIDGE_PHOTO_MAX_MB = 10  # 拍冰箱照片，认完就删

# 一周菜谱
PLAN_DAYS = 7
MEALS = {"breakfast": "早餐", "lunch": "午餐", "dinner": "晚餐"}
DISHES_PER_MEAL_MAX = 4
SHOPPING_MAX = 40  # 采购清单最多几样
DISCLAIMER = "菜谱由 AI 按您登记的情况排，仅供参考，不替代医生和营养师的饮食建议"
SHOP_LINK = "/s/shops/"  # 采购清单「去周边好店买」跳到周边好店（D-215），本服务不自己下单


CUSTOM_NAME_MAX = 60
CUSTOM_SERVINGS_MAX = 20
CUSTOM_INGREDIENTS_MAX = 20
CUSTOM_INGREDIENT_NAME_MAX = 40
CUSTOM_STEPS_MAX = 12
CUSTOM_STEP_MAX_LENGTH = 240
CUSTOM_AMOUNT_MAX = 100_000
