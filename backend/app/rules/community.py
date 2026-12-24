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

# ---- 社区活动（D-249）----
# 主办方三类：谁办的写谁，没有笼统的「官方」
EVENT_ORGANIZERS = {
    "property": "物业发起",
    "committee": "居委会/社区办",
    "merchant": "周边商户",
}
EVENT_STATUS = {
    "draft": "草稿",
    "published": "报名中",
    "full": "名额已满",
    "cancelled": "已取消",
    "ended": "已结束",
}
# 报名状态：waitlist 是候补，名额空出来按报名时间顺序转成 signed
# 活动开始前多少小时停止报名（D-323）
SIGNUP_CUTOFF_HOURS = 2
# 闲置最多几张图（D-325）
ITEM_PHOTOS_MAX = 3
SIGNUP_STATUS = {
    "signed": "已报名",
    "waitlist": "候补中",
    "cancelled": "已取消",
    "checked_in": "已签到",
}
EVENT_TITLE_MAX = 40
EVENT_PLACE_MAX = 60
# 居民端活动来源：物业/居委发的通知活动 vs 商户后台发布的活动（只展示信息）
ACTIVITY_SOURCES = {
    "property": "社区活动",
    "merchant": "商家活动",
}

# ---- 闲置物品短借（D-249 第二档；房屋车位不做）----
ITEM_STATUS = {
    "pending": "待审核",
    "rejected": "未通过",
    "available": "在售",
    "requested": "有人想要",
    "agreed": "已谈好",
    "sold": "已卖出",
    "off": "已下架",
}
ITEM_CATEGORIES = {
    "tool": "工具",
    "baby": "母婴",
    "appliance": "家电",
    "book": "图书",
    "outdoor": "户外",
    "other": "其他",
}

# ---- 邻居达人（D-249）----
TALENT_STATUS = {
    "pending": "待审核",
    "active": "可约",
    "paused": "暂停接单",
    "off": "已下架",
}
TALENT_SKILLS = {
    "tutor": "家庭辅导",
    "editing": "剪辑培训",
    "housekeeping": "保洁收纳",
    "hair": "理发",
    "cooking": "上门做饭",
    "photo": "摄影",
    "pet": "宠物照看",
    "other": "其他",
}

# 老数据里已经存在、但不再让新用户选的技能：只用于显示（D-309）
LEGACY_TALENT_SKILLS = {"repair": "家电维修"}
# 档期：free 可约 / held 被占待确认 / booked 已确认
SLOT_STATE = {
    "free": "可约",
    "held": "待确认",
    "booked": "已约",
}
TALENT_ORDER_STATUS = {
    "requested": "待达人确认",
    "accepted": "已确认",
    "done": "已完成",
    "declined": "已拒绝",
    "cancelled": "已取消",
    "expired": "已过期",
}
# 预约挂多久没确认就自动放档期（分钟）
SLOT_HOLD_MINUTES = 30
# 闲置/达人订单的线上收款状态（平台代收，暂不自动打款）
ORDER_PAY_STATUS = {
    "none": "不用线上付",
    "unpaid": "待付款",
    "paid": "已付款",
    "refunded": "已退款",
}

# ---- 评价与核销（D-256）----
# 能评价的三类对象：买到的闲置、做完的达人服务、参加过的活动
REVIEW_TARGETS = {
    "item": "闲置",
    "talent": "达人服务",
    "activity": "活动",
}
RATING_MIN = 1
RATING_MAX = 5
REVIEW_TEXT_MAX = 200
# 活动签到码位数（主办方在后台输入，居民现场报给主办方）
CHECKIN_CODE_DIGITS = 4

# ---- 举报与内容检查（D-258，规则按 B 方案）----
# 能举报的对象：闲置、达人（帖子走原来的 community_report，不改）
REPORT_TARGETS = {
    "item": "闲置",
    "talent": "达人",
    "post": "社区帖子",
}
# 同一个对象被这么多次举报就自动下架；达人不在表里 = 只提醒物业，由人判断（B 方案）
AUTO_HIDE_AFTER = {
    "item": 3,
}
# 发布前拦一下明显的广告/联系方式，先做词表，接外部审核以后再换
BANNED_WORDS = (
    "加微信",
    "加我微信",
    "微信号",
    "扫码加",
    "代购",
    "刷单",
    "返利",
    "贷款",
    "博彩",
    "兼职日结",
)
