"""AI 问诊规则（docs/rules/health.md）：免责、健康信息同意、危急症状、分诊建议、预约、提醒、保存期、摘要、评测。
来源 D-102、D-122（A4-41～A4-46、A5-40～A5-43）、D-125（A2-54、A2-55、A3-47～A3-50）。

危急症状清单只有这一份（D-102），管家和问诊都用它；正式清单要卫生服务中心医生确认（A2-55）。
"""

from datetime import timedelta

CENTER = "汉阳澍社区卫生服务中心"

# 免责（A4-41、A5-43）：页面顶部常驻一句；每条 AI 回答后面由代码附上「仅供参考」，不靠提示词
PAGE_DISCLAIMER = "AI 只做健康咨询和导诊，帮您判断该去哪看、挂哪个科，不能代替医生看病，不开药"
DISCLAIMER = "仅供参考，不能代替医生面诊"

# 健康信息单独同意（A4-45，D-102）：内容改了升版本，旧版本同意的要重新同意
CONSENT_VERSION = 1
CONSENT_ITEMS = (
    "保存您的问诊对话，下次打开还能接着看",
    "对话保存 30 天后自动删除，您也可以随时删",
    "您打开授权的那次问诊，签约家庭医生能看到摘要",
)

# 危急症状（A4-41）：居民说到这些，不问模型，直接整屏提示拨 120
# 代码 → (提示标题, 提示内容, 说法)
EMERGENCY = {
    "heart": (
        "可能是心脏的急症",
        "胸口压着疼、出冷汗、喘不上气，要马上去医院",
        ("胸口疼得厉害", "胸口压着疼", "胸口剧痛", "心口疼得厉害", "胸闷出冷汗", "胸口像压了石头"),
    ),
    "stroke": (
        "可能是中风的信号",
        "一边手脚没力气、说话不清、嘴歪，要马上去医院，越早越好",
        ("说话不清", "口齿不清", "嘴歪", "半边身子", "一边手脚没力", "一边胳膊没力", "半身不遂"),
    ),
    "breath": (
        "喘不上气要马上就医",
        "呼吸困难可能很危险，请马上拨打 120",
        ("喘不上气", "喘不过气", "呼吸困难", "上不来气", "嘴唇发紫"),
    ),
    "faint": (
        "昏倒、抽搐要马上就医",
        "请马上拨打 120，旁边的人不要往嘴里塞东西",
        ("昏倒", "晕倒", "晕过去", "叫不醒", "抽搐", "昏迷", "不省人事"),
    ),
    "bleed": (
        "可能是大出血",
        "吐血、大便像柏油一样黑、血止不住，要马上去医院",
        (
            "吐血",
            "吐了血",
            "吐了一口血",
            "呕血",
            "咳血",
            "大便发黑",
            "柏油样",
            "血止不住",
            "止不住血",
            "血还在往外冒",
            "血还在流",
            "大出血",
        ),
    ),
    "poison": (
        "可能是中毒",
        "误服药物、农药或煤气中毒，请马上拨打 120，带上药盒或瓶子",
        ("吃错药", "喝了农药", "煤气中毒", "一氧化碳中毒", "误服"),
    ),
    "allergy": (
        "可能是严重过敏",
        "喉咙发紧、脸和嘴唇一下子肿起来、喘不上气，请马上拨打 120",
        ("喉咙发紧", "喉头水肿", "嘴唇一下子肿", "脸一下子肿", "过敏性休克"),
    ),
    "mind": (
        "您现在的感受很重要",
        "请马上拨打 120，或心理援助热线 12356。您不是一个人",
        ("不想活", "想自杀", "轻生", "想死"),
    ),
}
# 说法前面紧挨着这些字的不算（「没有说话不清」）
NEGATIONS = ("没有", "没", "无", "不是", "未")
EMERGENCY_PHONE = "120"

# 危急时通知家属（A3-48，D-102、D-125）：老人档案里登记的家属联系人，用登记的手机号在居民端绑定过的发站内信和
# 公众号消息，没绑定的发短信；没登记家属联系人的发给同户成员。同一位居民一段时间内只通知一次，免得连着说几句就发几条。
FAMILY_CHANNELS = ("app", "wechat")
FAMILY_UNBOUND_CHANNELS = ("sms",)
FAMILY_GAP = timedelta(minutes=30)

# 分诊建议（A4-41）：四档，从轻到重
LEVELS = {
    "home": "在家观察",
    "clinic": "去社区卫生服务中心",
    "hospital": "尽快就医",
    "emergency": "打 120",
}
DEPTS = ("全科", "中医科", "康复科", "口腔科")  # 本中心的科室
TEXT_MAX = 500  # 居民一句话最多几个字
TURNS_MAX = 6  # 居民说到第几句还没给建议，就让模型按已知的信息给

# 问诊摘要（A5-41）：键 → 名称；居民没说的写「未提到」
SUMMARY_FIELDS = {
    "chief": "主诉",
    "duration": "持续时间",
    "accompany": "伴随症状",
    "history": "既往病史",
    "medication": "在用的药",
    "advice": "建议",
}
SUMMARY_MISSING = "未提到"

# 预约（A4-42）：只约本中心的号
SLOT_MINUTES = 30
SLOT_CAPACITY = 2  # 每个医生每 30 分钟几个号
HALF_DAYS = {"am": ("08:00", "11:30"), "pm": ("14:00", "17:00")}  # 出诊半天：第一个号 ~ 最后一个号结束
HALF_NAMES = {"am": "上午", "pm": "下午"}
BOOK_DAYS = 7  # 能约今天起几天内的号
BOOK_LEAD = timedelta(hours=2)  # 最早约多久以后的号
CONFIRM_WITHIN = timedelta(hours=2)  # 中心在工作时间内多久确认
CANCEL_BEFORE = timedelta(hours=2)  # 居民在就诊前多久以外可以自己取消
NOTE_MAX = 200

APPT_STATUS = {
    "pending": "待中心确认",
    "confirmed": "已确认",
    "moved": "中心改了时间",
    "done": "已就诊",
    "cancelled": "已取消",
}
# (现在, 下一步) → 谁能做：clinic 卫生服务中心、resident 居民
APPT_FLOW = {
    ("pending", "confirmed"): ("clinic",),
    ("pending", "moved"): ("clinic",),
    ("confirmed", "moved"): ("clinic",),
    ("moved", "confirmed"): ("resident",),
    ("moved", "cancelled"): ("resident", "clinic"),
    ("pending", "cancelled"): ("resident", "clinic"),
    ("confirmed", "cancelled"): ("resident", "clinic"),
    ("confirmed", "done"): ("clinic",),
}
OPEN_STATUSES = ("pending", "confirmed", "moved")  # 占号的状态
ROLE_NAME = "卫生服务中心"  # 流转表里 clinic 的叫法，和 rules/staff.py 的角色名一致

# 预约提醒（A4-44）：就诊前一天这个时间（北京时间）
REMIND_AT = "18:00"

# 对话保存期（A4-46）
RETENTION_DAYS = 30
PURGE_AT = "03:10"

# 转家庭医生（A5-43）
REFERRAL_STATUS = {"open": "等医生回复", "replied": "医生已回复"}
REPLY_MAX = 500

# 分诊评测（A5-42）
EVAL_CASES = 50
EVAL_TARGET_PERCENT = 85
