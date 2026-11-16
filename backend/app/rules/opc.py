"""接单赚钱规则（docs/rules/opc.md，D-124、D-140、D-144、D-149）：手艺人的手艺分类、主页审核、主页上限、推荐置顶、技能培训。

代码里的域名还叫 opc（D-124 起的名字，免得改表名和接口）；居民看到的是「接单赚钱」「手艺人」，不出现 OPC。
找人帮忙（需求广场）就是邻里社区的需求帖（community_post，kind=help），规则在 rules/community.py。
"""

# 手艺人做哪一类（开主页时选一个），顺序就是居民端筛选条的顺序
FIELDS = {
    "repair": "维修安装",
    "clean": "家政保洁",
    "craft": "手作美食",
    "edu": "教育辅导",
    "media": "摄影设计",
    "tech": "电脑手机",
    "care": "照护陪伴",
    "consult": "咨询代办",
    "other": "其他",
}

# 手艺人主页状态
STUDIO_STATUS = {
    "pending": "审核中",
    "approved": "已上线",
    "rejected": "没通过",
}
# 主页状态怎么走：(从, 到) → 谁能改
STUDIO_FLOW = {
    ("pending", "approved"): "社区运营",
    ("pending", "rejected"): "社区运营",
    ("rejected", "pending"): "手艺人",
    ("approved", "pending"): "手艺人",
}

# 手艺人主页上限
NAME_MAX = 16
INTRO_MAX = 200
AVAILABLE_MAX = 30
SERVICES_MAX = 5
SERVICE_NAME_MAX = 16
SERVICE_PRICE_MAX = 16
TAGS_MAX = 4
TAG_MAX = 8

# 主页照片、从业年限、服务范围（D-149）：照片都是可选的。头像 1 张，作品最多 WORKS_MAX 张（按手艺人排的顺序展示），
# 资质证书最多 CERTS_MAX 张——证书照片只给手艺人自己和社区运营审核看，邻居只看到「已核验证书」标记
PHOTO_MAX_MB = 15
PHOTO_KINDS = {
    "avatar": "本人照片",
    "work": "作品照片",
    "cert": "资质证书",
}
WORKS_MAX = 9
CERTS_MAX = 3
YEARS_MAX = 60  # 从业年限可不填
SCOPES = {
    "home": "上门",
    "shop": "到店",
    "online": "线上",
}

# 推荐置顶：社区运营在后台给口碑好的手艺人开，同时最多这么多位
PINNED_MAX = 5

# 技能培训（D-144）：社区开的接单培训课，教居民怎么接单、怎么把一门手艺做成服务。课由社区运营排，居民报名
COURSE_MODES = {
    "offline": "线下小班",
    "online": "线上直播",
}
ENROLL_CLOSE_HOURS = 2  # 开课前这么多小时截止报名
CANCEL_BEFORE_HOURS = 24  # 开课前这么多小时以外可以自己取消报名
