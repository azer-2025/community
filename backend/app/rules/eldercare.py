"""银发守护规则：呼救、未报平安、告警处置（docs/rules/eldercare.md）。"""

from datetime import timedelta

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
