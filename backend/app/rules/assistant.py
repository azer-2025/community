"""私人助理规则（docs/rules/assistant.md，D-136）：日程、提醒、待办，一句话解析，到点提醒，邮件和消息起草。"""

# 三种事项
KINDS = {"event": "日程", "reminder": "提醒", "todo": "待办"}

# 长度
TITLE_MAX = 40
NOTE_MAX = 200
SAY_MAX = 200  # 一句话最多多少字

# 提前多久提醒（分钟），居民在确认页选；0 是准时
REMIND_BEFORE = {
    0: "准时",
    5: "提前 5 分钟",
    15: "提前 15 分钟",
    30: "提前 30 分钟",
    60: "提前 1 小时",
    1440: "提前 1 天",
}
DEFAULT_REMIND_BEFORE = {"event": 30, "reminder": 0, "todo": 0}  # 待办只有设了时间才提醒

# 到点提醒（定时任务 assistant.remind）：发站内信
REMIND_CHANNELS = ("app",)
REMIND_EVERY_MINUTES = 1
REMIND_LATE_MAX_MINUTES = 60  # 中台停过一会儿：到点后这么久内还补发，再晚的不补

# 日历一次最多查多少天（月视图要 6 周）
RANGE_DAYS_MAX = 62

# 起草
DRAFT_SCENES = {
    "leave": "请假",
    "thanks": "感谢",
    "invite": "邀请",
    "apology": "致歉",
    "notice": "通知",
    "followup": "催办跟进",
    "greeting": "节日问候",
}
DRAFT_KINDS = {"message": "微信消息", "email": "邮件"}
DRAFT_TONES = {"formal": "正式", "warm": "亲切", "brief": "简短"}
POINTS_MAX = 500
