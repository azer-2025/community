"""报修与工单规则（docs/rules/tickets.md）。"""

from datetime import timedelta

SKILLS = ["水电", "管道", "门窗", "电梯", "燃气", "综合"]

# 报修分类 → 需要的师傅技能
CATEGORIES = {
    "水电": "水电",
    "管道漏水": "管道",
    "门窗门锁": "门窗",
    "电梯": "电梯",
    "燃气": "燃气",
    "公共设施": "综合",
    "其他": "综合",
}

URGENCY = {"normal": "一般", "urgent": "紧急", "critical": "特急"}

# 处理时限：从建单起算，接单、退回都不重新计算
URGENCY_LIMIT = {
    "normal": timedelta(hours=24),
    "urgent": timedelta(hours=2),
    "critical": timedelta(minutes=30),
}
# 剩余时间不足处理时限的这个比例时看板标黄
DUE_SOON_RATIO = 0.25
# 智能体、报修表单判断不了紧急度时用这个（D-014）
DEFAULT_URGENCY = "urgent"

# 未接单自动改派的等待时间（W4-02 定时任务使用）
ACCEPT_TIMEOUT = timedelta(minutes=15)
# 师傅拒单原因，选「其他」要写说明（D-019）
REJECT_REASONS = ["不在附近", "技能不对", "单太多", "休息请假", "其他"]

TICKET_STATUS = {
    "pending": "待派单",
    "assigned": "已派单",
    "processing": "处理中",
    "accepting": "待验收",
    "done": "已完成",
    "closed": "已关闭",
}
OPEN_STATUSES = ("pending", "assigned", "processing", "accepting")

# 后台允许的状态变更；师傅端的接单/完成走师傅 H5，不在此列
TICKET_TRANSITIONS = {
    "pending": {"closed"},
    "assigned": {"processing", "closed"},
    "processing": {"accepting", "closed"},
    "accepting": {"done", "processing"},
    "done": set(),
    "closed": set(),
}

# 待验收多久居民没确认就自动完成（D-014，定时任务归时限与超时）
AUTO_DONE_AFTER = timedelta(hours=48)
# 师傅完工至少要传的照片张数（D-019）
COMPLETE_MIN_PHOTOS = 1

# 居民可以自己取消的状态和取消原因（D-014）
RESIDENT_CANCELABLE = ("pending", "assigned")
CANCEL_REASONS = ["不需要修了", "已经自己修好", "重复提交了", "其他原因"]
# 居民验收时点「还没修好」的原因，退回原来的师傅（D-019）
RETURN_REASONS = ["问题还在", "修好了又坏了", "只修了一部分"]
# 同一张单两次催单的最短间隔（D-015）
URGE_INTERVAL = timedelta(hours=1)

# 完成后多久内可以评价（D-016）
RATE_WITHIN = timedelta(days=7)
# 这个星数及以上算好评，用于好评标签和好评率（D-019）
GOOD_RATING_MIN = 4
GOOD_TAGS = ["上门准时", "修得好", "态度好", "收拾干净", "讲得清楚"]
BAD_TAGS = ["来得慢", "没修好", "态度不好", "没收拾干净", "没讲清楚"]

# 报修照片（A3-20～A3-23，D-129）：居民报修一次最多带几张；看照片的临时链接多久失效
REPAIR_PHOTOS_MAX = 6
PHOTO_LINK_TTL = timedelta(minutes=30)
