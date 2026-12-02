"""家庭守护演练规则（docs/rules/family_care.md）。"""

from datetime import timedelta

DEMO_TICKET_SOURCE = "familycare"
TICKET_TITLE = "家庭守护演练 · 上门核实"
DEMO_BUILDING_ID = 890001
DEMO_FAMILY_BUILDING_ID = 890002
DEMO_STAFF = "care-demo-duty"
DEMO_ELDER_IDS = (890001, 890002)
DEMO_RESIDENT_IDS = (890001, 890002, 890003, 890004, 890005, 890006)
CHECKIN_STATES = {
    "reported": "今天已报平安",
    "pending": "尚未报平安",
    "empty": "暂无记录",
    "stale": "状态暂未更新",
}
GRANT_DEFAULT = False
GRANT_FIELDS = {
    "checkin": "view_checkin",
    "visit_apply": "request_visit",
    "medication_rate": "medication_rate",
    "medication_name": "medication_name",
    "chronic": "chronic",
    "security": "security",
}
CHRONIC_SUMMARY_DAYS = 7
CHRONIC_SUMMARY_LEVELS = {"normal": "stable", "notice": "fluctuating", "warn": "attention", "urgent": "attention"}
CHRONIC_SUMMARY_LABELS = {
    "empty": "暂无测量记录",
    "stable": "记录整体平稳",
    "fluctuating": "部分记录有波动",
    "attention": "有需要关注的记录",
}
SECURITY_SUMMARY_LABELS = {
    "normal": "今日暂无待处理安防异常",
    "warning": "有居家安防提醒",
    "alert": "发现居家安防异常",
}
BRIEF_CACHE_SECONDS = 60
BRIEF_RETRY_SECONDS = 10
BRIEF_CACHE_LIMIT = 256
BRIEF_MODEL_TIMEOUT_SECONDS = 2
BRIEF_CHECKIN_PHRASES = {
    "reported": ("长辈今天已报平安", "今天收到了长辈的报平安"),
    "pending": ("长辈今天还没报平安", "今天暂未收到长辈的报平安"),
    "empty": ("暂未收到长辈的报平安记录", "长辈暂时没有报平安记录"),
    "stale": ("长辈的报平安状态有待更新", "今天的报平安状态暂未更新"),
    "away": ("长辈今天外出，报平安提醒已暂停", "长辈处在外出免打扰时段"),
}
VISIT_STATES = {
    "pending": "待接单",
    "assigned": "已接单",
    "processing": "已到场",
    "done": "已回执",
}
VISIT_NEXT_STATE = {"pending": "assigned", "assigned": "processing", "processing": "done"}
VISIT_OUTCOMES = {
    "safe": "已确认平安",
    "no_answer": "无人应答／暂未核实",
    "referred": "发现异常，已转应急",
}
DEMO_WAIT_WARNING = timedelta(minutes=10)
PILOT_ACCEPT_TIMEOUT_MINUTES = 10
MAX_ACCEPT_TIMEOUT_MINUTES = 120
MAX_DUTY_SHIFTS = 128
NOTE_MAX = 120
PAGE_SIZE = 20
VISIT_NOTE_PREVIEW_LIMIT = 5
VISIT_SUPPLEMENT_EVENT = "家属补充核实说明"
VISIT_HANDOFF_EVENT = "上门核实交班"
VISIT_ESCALATION_EVENT = "上门核实超时转派"
VISIT_ROOM_EVENT = "上门核实转值班室"
VISIT_PHONE_FALLBACK_EVENT = "上门核实电话兜底提示"
PILOT_DEFAULT_ENABLED = False
PILOT_SERVICE_HOURS = "暂未公布"
PILOT_DUTY_PHONE = ""  # 真实值班电话由管理员配置，未配置时不返回示例号码。
PILOT_NOT_OPEN = "pilot_not_open"
PILOT_CLOSED_MESSAGE = "本楼栋暂未开放家庭守护试点"
PILOT_VISIT_TITLE = "家庭守护 · 上门核实"
PILOT_OPERATION = "family_care_pilot"
ROSTER_OPERATION = "family_care_roster"
INVITATION_HOURS = 48
INVITATION_DAILY_MAX = 10
RESIDENCE_CONFLICT = "老人档案与当前住址不一致或登记了多个住址，请联系物业核对"
