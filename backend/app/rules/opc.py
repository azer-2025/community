"""社区 OPC 规则（docs/rules/opc.md，D-124）：主理人领域、入驻审核、共享空间时段与预约上限、活动类型、扶持政策怎么挑。

OPC = One Person Company，一人公司。社区 OPC 是社区里开一人公司的居民（主理人）：亮出自己能做的服务、接邻居的需求；
社区给他们入驻、共享工位和会议室、扶持政策、活动沙龙这些孵化服务。需求就是邻里社区的求助帖（community_post，kind=help）。
"""

# 主理人做哪一行（入驻时选一个），顺序就是居民端筛选条的顺序
FIELDS = {
    "design": "设计",
    "dev": "编程开发",
    "media": "摄影视频",
    "write": "文案自媒体",
    "edu": "教育培训",
    "craft": "手作美食",
    "consult": "咨询财税",
    "other": "其他",
}

# 入驻申请状态
STUDIO_STATUS = {
    "pending": "审核中",
    "approved": "已入驻",
    "rejected": "没通过",
}
# 入驻状态怎么走：(从, 到) → 谁能改
STUDIO_FLOW = {
    ("pending", "approved"): "社区运营",
    ("pending", "rejected"): "社区运营",
    ("rejected", "pending"): "主理人",
    ("approved", "pending"): "主理人",
}

# 主理人主页上限
NAME_MAX = 16
INTRO_MAX = 200
SERVICES_MAX = 5
SERVICE_NAME_MAX = 16
SERVICE_PRICE_MAX = 16
TAGS_MAX = 4
TAG_MAX = 8

# 共享空间：工位按座位数订，会议室一次一整间
SPACE_KINDS = {
    "desk": "共享工位",
    "room": "会议室",
}
# 预约时段（北京时间）：键 → (名称, 开始, 结束)
SLOTS = {
    "am": ("上午", "09:00", "12:00"),
    "pm": ("下午", "14:00", "18:00"),
    "eve": ("晚上", "19:00", "21:30"),
}
# 能约今天起这么多天内的
BOOK_DAYS = 7
# 每人同时最多留着这么多个还没到的预约
BOOK_ACTIVE_MAX = 3
# 时段开始前这么多分钟以内不能取消（临时取消，别人来不及约）
CANCEL_BEFORE_MIN = 60

# 活动类型
EVENT_KINDS = {
    "salon": "沙龙",
    "class": "培训课",
    "match": "供需对接",
}

# 扶持政策：从惠民政策库（D-231）里挑居民能申请、已上架、名称或摘要带这些词的
POLICY_WORDS = ("创业", "灵活就业", "技能提升")
