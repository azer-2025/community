"""社区治理规则（docs/rules/gov.md，D-147）：随手拍报事、社区公告、政策问答、志愿服务。"""

# ---- 随手拍 / 一句话报事 ----
# 公共区域的问题；家里的报修走物业「报事报修」（rules/tickets.py），不在这里
CATEGORIES = {
    "light": "路灯照明",
    "road": "道路井盖",
    "garbage": "垃圾环境",
    "parking": "占道停车",
    "noise": "噪音扰民",
    "green": "绿化园林",
    "facility": "公共设施",
    "safety": "安全隐患",
    "other": "其他",
}
# 进度：居民提交 → 工作人员受理 → 处理中 → 办结；受理后可以直接办结（小事当场办完）
STATUSES = {"submitted": "待受理", "accepted": "已受理", "processing": "处理中", "done": "已办结"}
FLOW = {
    "submitted": ("accepted",),
    "accepted": ("processing", "done"),
    "processing": ("done",),
    "done": (),
}
OPEN_STATUSES = ("submitted", "accepted", "processing")
# 处理报事的后台角色（rules/staff.py 的 ROLES）；admin 总是可以
HANDLER_ROLES = ("manager", "grid", "cs")
TEXT_MIN = 4
TEXT_MAX = 200
PLACE_MAX = 30
PHOTOS_MAX = 6  # 居民报事、工作人员办结各自最多几张
PHOTO_MAX_MB = 10
NOTE_MAX = 200  # 受理、处理、办结时写的说明
ACCEPT_WITHIN_HOURS = 24  # 页面上写「24 小时内有人受理」，超时统计待做
BUILDING_COUNT = 12  # 汉阳澍小区 1～12 栋，报事选「几栋附近」
# 报事选位置时的常用地点（不在楼栋附近的）
PLACES = (
    "小区南门",
    "小区北门",
    "中心花园",
    "健身广场",
    "地下车库",
    "快递驿站",
    "垃圾分类站",
    "儿童游乐区",
)
PUBLIC_LIST_MAX = 50  # 「大家报的」一次最多列几条

# ---- 社区公告 ----
NOTICE_NEW_DAYS = 3  # 发布 3 天内标「新」
PINNED_MAX = 3  # 最多同时置顶几条
HOME_NOTICES = 2  # 社区治理首页显示几条公告

# ---- 政策问答 ----
QUESTION_MAX = 200
POLICY_CARDS_MAX = 5  # 回答下面最多列几条相关政策
QUICK_QUESTIONS = (
    "我家老人 70 岁能领什么补贴？",
    "孩子上幼儿园有补助吗？",
    "残疾人有哪些补贴？",
    "失业了能领什么？",
    "医保怎么报销？",
)
DISCLAIMER = "回答由 AI 根据社区政策库整理，仅供参考，以经办窗口的答复为准"
AI_DOWN = "AI 暂时答不了，下面是按关键字找到的政策，可以点进去看"

# ---- 志愿服务 ----
VOLUNTEER_KINDS = {
    "clean": "环境清洁",
    "elder": "助老陪伴",
    "civil": "文明劝导",
    "help": "便民服务",
    "kids": "关爱儿童",
    "safety": "平安巡逻",
}
CANCEL_BEFORE_HOURS = 2  # 开始前 2 小时以前可以取消报名，之后不能取消
# 志愿时长：活动结束后按活动写的时长记，工作人员标了「没到」的不记
# 等级：累计志愿时长（小时）达到多少
LEVELS = (
    (0, "新手志愿者"),
    (10, "一星志愿者"),
    (30, "二星志愿者"),
    (60, "三星志愿者"),
    (100, "四星志愿者"),
    (150, "五星志愿者"),
)
# 徽章：(键, 名字, 活动类别（空 = 不限）, 参加几次)
BADGES = (
    ("first", "初次上岗", "", 1),
    ("regular", "热心常客", "", 10),
    ("clean", "环境卫士", "clean", 3),
    ("elder", "敬老之星", "elder", 3),
    ("kids", "护苗使者", "kids", 3),
    ("safety", "平安守护", "safety", 3),
)
HOME_VOLUNTEER = 3  # 社区治理首页显示几个正在招募的活动
