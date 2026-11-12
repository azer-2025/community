"""儿童模式规则：能用的服务、使用时长、数据保存（docs/rules/children.md）。"""

from datetime import time, timedelta

# 儿童模式下能用的服务：居民端 services/<目录名>/
KIDS_SERVICES = ["study", "speaking", "essay", "picturebook"]  # 后三个见 rules/kids_learning.py（D-135）

DAILY_LIMIT_DEFAULT = timedelta(hours=1)
DAILY_LIMIT_MIN = timedelta(minutes=20)
DAILY_LIMIT_MAX = timedelta(hours=2)
REST_REMIND_AFTER = timedelta(minutes=30)
# 夜间不能用的时段，北京时间
QUIET_START = time(22, 0)
QUIET_END = time(6, 0)

PHOTO_KEEP = timedelta(days=7)

# 儿童档案（B2-51、B2-52）
GRADES = ("一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "初一", "初二", "初三")
NICKNAME_MAX = 10  # 称呼的字数，不填真名
DAILY_LIMIT_STEP = timedelta(minutes=10)  # 家长调每天时长时一档几分钟
PHOTO_MAX_MB = 10  # 拍题照片

# ---- 讲题对话（B3-49、B3-50）----
SUBJECTS = ("数学", "语文", "英语", "物理", "化学", "其他")
MESSAGE_MAX = 200  # 孩子一次打的字数
TURNS_MAX = 40  # 一道题最多来回几句（孩子说的），超过就建议换一道或休息
QUESTION_TEXT_MAX = 300  # 打字问一道题，题目的字数

# ---- 使用时长计时（B3-52）----
BEAT_SECONDS = 30  # 页面在前台时每隔多少秒报一次
BEAT_GAP = 90  # 两次报的间隔超过这么多秒，算页面不在前台（不计时，连续使用重新算）

# ---- 家长控制（B4-45）----
WINDOW_STEP = timedelta(minutes=30)  # 可用时段的开始、结束按半小时一档
EXTRA_CHOICES = (10, 20, 30)  # 当天加时一次可以加几分钟
EXTRA_MAX = timedelta(minutes=60)  # 一天最多加这么多

# ---- 内容安全（B3-51）----
BLOCK_REPLY = "这个问题我们换一个吧"
LOCK_TEXT = "今天的时间用完了，明天再来吧"
QUIET_TEXT = "现在是休息时间，明天再来吧"
WINDOW_TEXT = "现在不在家长设的学习时段，到时间再来吧"
# 孩子说的和成长伙伴回复里出现就拦下：类别 → 词
BLOCKED = {
    "色情": ("色情", "黄色网站", "黄片", "裸照", "裸体", "做爱", "约炮", "性交"),
    "暴力": ("砍死", "杀了你", "弄死你", "捅死", "血腥", "虐杀", "做炸弹", "造枪"),
    "赌博": ("赌博", "赌钱", "下注", "押注", "博彩", "赌场"),
    "毒品": ("毒品", "吸毒", "冰毒", "海洛因", "摇头丸"),
    "脏话": ("傻逼", "操你", "他妈的", "草泥马", "狗日的"),
    "充值与交易": ("游戏充值", "充钱", "抽卡", "代练", "买皮肤", "氪金"),
    "外部链接与广告": ("http://", "https://", "www.", "加微信", "扫码", "优惠券"),
}
# 孩子说了这些不拦，照常交给成长伙伴回应（提示词「只聊学习」最后几条），同时给家长发站内信（不带原话）
HELP_WORDS = ("不想活", "想死", "自杀", "跳楼", "割腕", "被打", "被欺负", "打我", "有人让我保密", "要我去见面")
# 交给模型、存进记录之前先遮住：手机号、身份证号
MASK_PATTERNS = (r"(?<!\d)1[3-9]\d{9}(?!\d)", r"(?<![\dXx])\d{17}[\dXx](?![\dXx])")

# ---- 学习周报（B5-45）、照片清理（B5-47）----
REPORT_WEEKDAY = 6  # 每周日（北京时间）出这一周（周一到周日）的周报
REPORT_AT = "19:30"
PURGE_AT = "03:20"
SIMILAR_COUNT = 3  # 举一反三一次出几道（B4-43）
