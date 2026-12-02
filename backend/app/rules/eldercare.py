"""银发守护规则：呼救、跌倒、未报平安、外出暂停、设备在线、告警处置（docs/rules/eldercare.md）。"""

from datetime import timedelta

ALERT_KIND = {"sos": "紧急呼救", "fall": "跌倒", "no_checkin": "未报平安"}
ALERT_STATUS = {
    "open": "待处置",
    "notified": "已通知家属",
    "acked": "家属已确认",
    "escalated": "已升级值班",
    "handled": "已处置",
    "cancelled": "已解除",
}
# 还在进行中的告警（老人再按一次不另建，并进同一条）
ACTIVE_STATUSES = ("open", "notified", "acked", "escalated")
ALERT_OUTCOMES = ["误触", "已联系家属处理", "上门查看无碍", "已送医", "已拨打 120", "其他"]
# 呼救后家属多久未确认就升级到值班；跌倒用同一个（D-103）
SOS_ESCALATE_AFTER = timedelta(seconds=30)

# 呼救、跌倒怎么通知家属：第一联系人打电话 + 短信 + 站内信，其余联系人短信 + 站内信（没绑定居民端的只有手机号，收不到站内信）
SOS_FIRST_CHANNELS = ("app", "sms", "voice")
SOS_OTHER_CHANNELS = ("app", "sms")
# 家属在居民端点的确认：我知道了 / 我去处理；跌倒还能点「是误报」，告警解除（D-103）
ACK_ACTIONS = {"know": "我知道了", "handle": "我去处理", "false_alarm": "是误报"}

# 未报平安两段式：过了老人自己的报平安时间这么久还没报，提醒老人本人（第一段）
CHECKIN_REMIND_AFTER = timedelta(minutes=30)
# 提醒老人后再过这么久还没报，生成「未报平安」告警并通知家属（第二段）
CHECKIN_FAMILY_AFTER = timedelta(minutes=30)
# 通知家属后这么久没人确认，升级值班（不建工单）
CHECKIN_ESCALATE_AFTER = timedelta(minutes=30)
CHECKIN_REMIND_CHANNELS = ("app", "voice")
CHECKIN_FAMILY_CHANNELS = ("app", "sms")
# 家属主动提醒按家属北京时间每日去重，按老人跨家属限频。
MANUAL_FAMILY_REMINDER_BIZ = "checkin"
MANUAL_FAMILY_REMINDER_COOLDOWN = timedelta(minutes=30)
MANUAL_FAMILY_REMINDER_EXTERNAL_CHANNELS = ("sms", "voice")
VOICE_CHECKIN_KEY = "1"
VOICE_CHECKIN_WINDOW = timedelta(minutes=10)

# 外出暂停报平安：一次最长多少天
AWAY_MAX_DAYS = 60

# 设备多久没心跳算离线（同 D-103 雷达离线 10 分钟）
DEVICE_OFFLINE_AFTER = timedelta(minutes=10)
# 设备上报的事件类型（统一事件格式，A2-57）
DEVICE_EVENTS = {"sos": "按键呼救", "fall": "跌倒", "checkin": "短按报平安", "heartbeat": "心跳"}
# 呼救从哪来
SOS_SOURCES = {
    "button": "居民端一键呼救",
    "device": "呼救设备",
    "radar": "跌倒雷达",
    "demo": "演示模拟",
    "dev": "后台模拟",
}
