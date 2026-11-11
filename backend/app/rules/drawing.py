"""AI 绘画规则（docs/rules/drawing.md）：免费次数、各类作品扣几次、照片大小与保存期、生成状态、贺卡祝福语。"""

MONTHLY_FREE = 10  # 每户每月免费次数，按北京时间自然月

# 作品类型 → (名字, 扣几次)；类型编号存进作品表 drawing_work.kind
KINDS = {
    "avatar": ("卡通头像", 1),
    "card": ("节日贺卡", 1),
    "animate": ("画作变动画", 2),
}

PHOTO_MAX_MB = 10
PHOTO_KEEP_DAYS = 30
WORK_KEEP_DAYS = 365

# 生成状态：编号存进作品表 drawing_work.status → 给居民看的名字
STATUS = {
    "queued": "排队中",
    "running": "生成中",
    "done": "完成",
    "failed": "失败",
    "blocked": "没通过审核",
}

GREETING_MAX = 40  # 贺卡祝福语字数

# 贺卡祝福语违禁词（B4-65，D-233）：类别 → 词，命中就不让提交。没用营销内容那张表（rules/marketing.py）：
# 那是广告法用语（「最好」「延年益寿」），放在祝福语里是正常的话
GREETING_BANNED = {
    "辱骂": ("傻逼", "煞笔", "他妈的", "去死", "王八蛋", "贱人", "脑残", "废物", "滚蛋"),
    "低俗": ("色情", "裸照", "约炮", "做爱", "嫖娼", "卖淫", "黄片"),
    "违法": ("赌博", "博彩", "毒品", "冰毒", "大麻", "枪支", "代开发票", "办证", "套现"),
    "诈骗引流": ("加微信", "加我微信", "转账", "中奖", "刷单", "贷款", "扫码领"),
    "政治": ("法轮功", "台独", "藏独", "疆独"),
}


def cost_of(kind: str) -> int:
    return KINDS[kind][1]


# 画作变动画（B3-32）：万相图生视频，固定 5 秒、无声；分辨率按测试服务器出网带宽选 480P（D-117）
ANIMATE_SECONDS = 5
ANIMATE_RESOLUTION = "480P"

# 冲印（B3-35、B3-36）：尺寸编号 → (名字, 单价 分)。价格是演示价（D-203、docs/survey/print-vendors.md），以冲印商报价为准
PRINT_SIZES = {
    "6in": ("6 寸照片", 300),
    "7in": ("7 寸照片", 500),
    "8in-frame": ("8 寸带框", 3900),
    "card": ("对折贺卡带信封", 1200),
}
CARD_ONLY_SIZES = ("card",)  # 只有节日贺卡能印成对折贺卡
PRINTABLE_KINDS = ("avatar", "card")  # 动画不能冲印
PRINT_QTY_MAX = 20  # 一单一种尺寸最多印几张

# 冲印单状态：编号存进 print_order.status → 给居民和后台看的名字
PRINT_STATUS = {
    "unpaid": "待支付",
    "paid": "待接单",
    "accepted": "冲印中",
    "printed": "送驿站中",
    "arrived": "待取件",
    "picked": "已取件",
    "closed": "已取消",
}
# 冲印单往下走一步：当前状态 → (下一状态, 谁来点, 按钮上的字)。角色见 rules/staff.py
PRINT_FLOW = {
    "paid": ("accepted", "printer", "接单"),
    "accepted": ("printed", "printer", "印好了，送驿站"),
    "printed": ("arrived", "station", "已到驿站"),
    "arrived": ("picked", "station", "居民已取件"),
}
PICKUP_CODE_DIGITS = 6
# 冲印单走到这一步时给下单居民发通知（B4-64，D-233）：状态 → 渠道（rules/notify.py 的 CHANNELS）。
# 到驿站要去取，站内信之外再发短信；短信服务商没接之前只记录（D-119）
PRINT_NOTIFY = {
    "accepted": ("app",),
    "arrived": ("app", "sms"),
    "picked": ("app",),
}
# 到驿站时同时在快递驿站登记一件包裹（D-233）：运单号前缀 + 冲印单号，快递公司记「其他」
PRINT_PARCEL_PREFIX = "HYSPRINT"
PRINT_PARCEL_CARRIER = "其他"
