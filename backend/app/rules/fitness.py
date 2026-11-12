"""健身教练规则（docs/rules/fitness.md，D-133）：问卷选项、训练计划怎么排、打卡、拍照纠正动作、社区场馆种类。"""

# 问卷
GOALS = {"fat_loss": "减脂", "muscle": "增肌塑形", "stamina": "增强体能", "health": "保持健康"}
LEVELS = {"new": "刚开始练", "some": "偶尔练", "regular": "经常练"}
MINUTES = (20, 30, 45, 60)  # 每次能练多久（分钟）
DAYS_PER_WEEK = (2, 3, 4, 5)  # 每周练几天
EQUIPMENT = {
    "none": "徒手",
    "mat": "瑜伽垫",
    "dumbbell": "哑铃",
    "band": "弹力带",
    "rope": "跳绳",
    "gym": "健身房器械",
}
LIMITS_MAX = 100  # 伤病和注意事项最多几个字

# 训练计划：大模型按问卷排 4 周，每周的天数和问卷一样；每天的动作数、时长在下面的范围里，不合格的重排一次
PLAN_WEEKS = 4
ITEMS_MIN, ITEMS_MAX = 3, 8
MINUTES_OVER = 10  # 一天的时长最多比问卷多几分钟

# 打卡：练完点一下，选感觉怎样
FEELS = {"easy": "轻松", "ok": "刚好", "hard": "太累"}
HARD_RECENT, HARD_HINT = 3, 2  # 最近 3 次里有 2 次太累，提示可以重排计划降低强度

# 拍照纠正动作：一次拍 1～3 张（不同角度、动作的不同阶段）；端侧实时姿态识别一期不做（D-133）
FORM_PHOTOS_MAX = 3
FORM_EXERCISES = ("深蹲", "俯卧撑", "平板支撑", "弓步蹲", "臀桥", "硬拉", "开合跳", "其他")
FORM_TIPS_MAX = 4  # 纠正建议最多列几条

# 社区场馆种类
VENUE_KINDS = {
    "gym": "健身房",
    "basketball": "篮球场",
    "badminton": "羽毛球馆",
    "table_tennis": "乒乓球室",
    "fitness_path": "健身路径",
    "swim": "游泳馆",
}
