"""慢病管理规则（docs/rules/chronic.md，D-133）：记哪几项、能填的范围、血压血糖心率的分级、异常怎么提醒、趋势看几天。

分级照《中国高血压防治指南（2018 年修订版）》和《中国 2 型糖尿病防治指南（2020 年版）》的常用切点，只用来提醒居民留意和复测，
不是诊断；正式上线前请社区卫生服务中心的家庭医生确认（物业确认待实地）。
"""

# 记哪几项：代码 → (名称, 单位)
KINDS = {
    "bp": ("血压", "mmHg"),
    "glucose": ("血糖", "mmol/L"),
    "hr": ("心率", "次/分"),
    "weight": ("体重", "kg"),
}

# 能填的范围（超出的多半是填错了，不收）：(最小, 最大)
RANGES = {
    "systolic": (50, 260),
    "diastolic": (30, 160),
    "glucose": (1.0, 35.0),
    "hr": (30, 220),
    "weight": (20.0, 200.0),
}

# 血糖什么时候测的
GLUCOSE_CONTEXTS = {"fasting": "空腹", "after_meal": "餐后 2 小时", "random": "随机"}

# 数据从哪来
SOURCES = {"manual": "手动填", "photo": "拍血压计", "device": "设备上报"}

# 级别：normal 正常、notice 留意（只在页面标出来）、warn 异常（提醒本人和授权家属）、urgent 危急（同上，并提示马上就医）
LEVELS = {"normal": "正常", "notice": "留意", "warn": "异常", "urgent": "危急"}
NOTIFY_LEVELS = ("warn", "urgent")
LEVEL_ADVICE = {
    "normal": "",
    "notice": "比理想值高一点，注意清淡饮食、按时测量",
    "warn": "安静休息 5 分钟后再测一次；连着几天都这样，请找家庭医生看看",
    "urgent": "请马上坐下休息并复测；有胸痛、剧烈头痛、手脚无力、说话不清、意识模糊，立刻打 120",
}

# 血压分级：从上往下第一个对上的；收缩压、舒张压任一项达到就算
BP_HIGH = (
    ("高血压 3 级", "urgent", 180, 110),
    ("高血压 2 级", "warn", 160, 100),
    ("高血压 1 级", "warn", 140, 90),
    ("正常高值", "notice", 120, 80),
)
# 血压偏低：收缩压低于或舒张压低于
BP_LOW = ("血压偏低", "warn", 90, 60)

# 血糖偏低：低于这个值，从上往下第一个对上的（不分什么时候测的）
GLUCOSE_LOW = (
    ("严重低血糖", "urgent", 3.0),
    ("低血糖", "warn", 3.9),
)
# 血糖偏高：达到这个值，从上往下第一个对上的
GLUCOSE_HIGH = {
    "fasting": (
        ("血糖很高", "urgent", 16.7),
        ("空腹血糖偏高", "warn", 7.0),
        ("空腹血糖受损", "notice", 6.1),
    ),
    "after_meal": (
        ("血糖很高", "urgent", 16.7),
        ("餐后血糖偏高", "warn", 11.1),
        ("餐后血糖略高", "notice", 7.8),
    ),
    "random": (
        ("血糖很高", "urgent", 16.7),
        ("随机血糖偏高", "warn", 11.1),
    ),
}

# 心率：偏慢是低于，偏快是达到
HR_LOW = (
    ("心率过慢", "urgent", 40),
    ("心率偏慢", "warn", 50),
)
HR_HIGH = (
    ("心率过快", "urgent", 130),
    ("心率偏快", "warn", 110),
    ("心率略快", "notice", 101),
)

# 提醒家属：同一个人同一项，这么多小时内只提醒家属一次（本人每次都提醒）
FAMILY_QUIET_HOURS = 6
FAMILY_CHANNELS = ("app", "wechat")
FAMILY_UNBOUND_CHANNELS = ("sms",)
SELF_CHANNELS = ("app",)

# 趋势图能看几天
TREND_DAYS = (7, 30)

# 拍血压计屏幕：一次一张
SCAN_PHOTOS_MAX = 1

# 设备上报：哪几种设备能绑定
DEVICE_KINDS = {"bp": "血压计", "glucose": "血糖仪"}
DEVICE_SN_MAX = 40

# 家庭医生随访方式
FOLLOWUP_WAYS = {"visit": "上门", "phone": "电话", "clinic": "门诊"}
