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
VISIT_STATES = {
    "pending": "待接单",
    "assigned": "已接单",
    "processing": "已到场",
    "done": "已回执",
}
VISIT_OUTCOMES = {
    "safe": "已确认平安",
    "no_answer": "无人应答／暂未核实",
    "referred": "发现异常，已转应急",
}
DEMO_WAIT_WARNING = timedelta(minutes=10)
NOTE_MAX = 120
PAGE_SIZE = 20
PILOT_DEFAULT_ENABLED = False
PILOT_SERVICE_HOURS = "暂未公布"
PILOT_DUTY_PHONE = ""  # 真实值班电话由管理员配置，未配置时不返回示例号码。
PILOT_NOT_OPEN = "pilot_not_open"
PILOT_CLOSED_MESSAGE = "本楼栋暂未开放家庭守护试点"
PILOT_VISIT_TITLE = "家庭守护 · 上门核实"
PILOT_OPERATION = "family_care_pilot"
INVITATION_HOURS = 48
INVITATION_DAILY_MAX = 10
RESIDENCE_CONFLICT = "老人档案与当前住址不一致或登记了多个住址，请联系物业核对"
