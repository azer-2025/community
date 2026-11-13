"""邻里社区规则（docs/rules/community.md，D-118）：帖子话题、求助分类与状态、字数图片上限、举报隐藏、急事转走、感谢积分。"""

# 帖子话题（像小红书的频道），顺序就是居民端话题条的顺序
TOPICS = {
    "life": "日常",
    "kids": "晒娃",
    "food": "美食",
    "pet": "宠物",
    "idle": "闲置",
    "home": "装修",
    "sport": "运动",
}

# 需求分类（居民端原来叫求助，D-124 改叫需求；代码里还是 help）。D-140 收成四类加其他：
# 原来的「搭把手」「问事」并进「办事」（迁移 0055 改了已有帖子）
HELP_KINDS = {
    "borrow": "借东西",
    "lost": "寻物",
    "pickup": "代收代取",
    "errand": "办事",
    "other": "其他",
}

# 需求状态
HELP_STATUS = {
    "open": "待接单",
    "taken": "有人接了",
    "solved": "已解决",
    "closed": "已关闭",
}
# 需求状态怎么走：(从, 到) → 谁能改
HELP_FLOW = {
    ("open", "taken"): "发需求的人",
    ("taken", "open"): "发需求的人",
    ("open", "solved"): "发需求的人",
    ("taken", "solved"): "发需求的人",
    ("open", "closed"): "发需求的人",
}

# 上限
TITLE_MAX = 30
BODY_MAX = 1000
IMAGES_MAX = 9
HELP_IMAGES_MAX = 3
COMMENT_MAX = 300
MESSAGE_MAX = 300
NICKNAME_MAX = 12
PHOTO_MAX_MB = 15

# 举报：不同居民举报满这么多次，帖子自动隐藏、进后台复核
REPORT_HIDE_AT = 3
REPORT_REASONS = {
    "ad": "广告推销",
    "rude": "辱骂攻击",
    "fake": "虚假信息",
    "privacy": "泄露隐私",
    "other": "其他",
}

# 急事不在论坛等：求助里出现这些词，不发帖，转去报修或一键呼救
URGENT = {
    "repair": ("漏水", "跑水", "爆管", "停电", "电梯困人", "困在电梯"),
    "sos": ("着火", "起火", "火灾", "煤气", "燃气泄漏", "摔倒", "晕倒", "昏迷", "救命", "急救", "喘不上气"),
}

# 感谢积分：求助人点「已解决」并感谢帮忙的邻居，对方得这么多社区积分
THANKS_POINTS = 10

# 名字怎么显示
NAME_SHOW = {
    "unit": "楼栋单元",
    "anon": "只显示邻居",
}
