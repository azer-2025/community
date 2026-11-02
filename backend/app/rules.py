"""业务规则（与 docs/rules.md 保持一致，改规则两边一起改）。"""

from datetime import timedelta

ROLES = {
    "admin": "平台管理员",
    "manager": "物业管家",
    "supervisor": "维修主管",
    "duty": "值班员",
    "cs": "物业客服",
}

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

# 处理时限：从建单起算
URGENCY_LIMIT = {
    "normal": timedelta(hours=24),
    "urgent": timedelta(hours=2),
    "critical": timedelta(minutes=30),
}

# 未接单自动改派的等待时间（W4-02 定时任务使用）
ACCEPT_TIMEOUT = timedelta(minutes=15)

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

ALERT_KIND = {"sos": "紧急呼救", "no_checkin": "未报平安"}
ALERT_STATUS = {
    "open": "待处置",
    "notified": "已通知家属",
    "escalated": "已升级值班",
    "handled": "已处置",
}
ALERT_OUTCOMES = ["误触", "已联系家属处理", "上门查看无碍", "已送医", "已拨打 120", "其他"]
# 呼救后家属多久未确认就升级到值班（W5-01 规则引擎使用）
SOS_ESCALATE_AFTER = timedelta(seconds=30)
