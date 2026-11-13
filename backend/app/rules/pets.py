"""宠物管家规则（docs/rules/pets.md，D-131）：宠物档案、疫苗驱虫间隔与提醒、健康问答、附近宠物店和宠物医院。"""

SPECIES = {"cat": "猫", "dog": "狗", "other": "其他"}
GENDERS = {"": "不知道", "male": "公", "female": "母"}

PETS_MAX = 10  # 一户最多几只
NAME_MAX = 10
BREED_MAX = 20
WEIGHT_MAX_KG = 100
PHOTO_MAX_MB = 10

# 疫苗、驱虫：做了一次以后，下次按这个间隔（天）提醒，居民可以自己改下次时间
CARE_KINDS = {"vaccine": "疫苗", "deworm_in": "体内驱虫", "deworm_out": "体外驱虫"}
CARE_INTERVAL_DAYS = {"vaccine": 365, "deworm_in": 90, "deworm_out": 30}
# 幼宠（不满这么多天）间隔短：基础免疫 3 周一针，体内驱虫每月一次
YOUNG_DAYS = 180
YOUNG_INTERVAL_DAYS = {"vaccine": 21, "deworm_in": 30, "deworm_out": 30}
REMIND_BEFORE_DAYS = 7  # 下次时间前几天开始在首页提醒；过了没做的一直提醒
CARE_NAME_MAX = 20

# 健康问答
QUESTION_MAX = 300
# 说到这些症状一律提示尽快带去宠物医院，不等回答
URGENT_SIGNS = (
    "抽搐",
    "呼吸困难",
    "喘不上气",
    "大量出血",
    "流血不止",
    "误食",
    "中毒",
    "昏迷",
    "叫不醒",
    "瘫",
    "尿不出",
    "便血",
    "吐血",
    "持续呕吐",
    "车祸",
    "骨折",
)
URGENT_TEXT = "这种情况可能有危险，请尽快带它去宠物医院，路上注意保暖、别喂吃的。"
DISCLAIMER = "回答由 AI 生成，仅供参考，不替代兽医诊断；情况不好请尽快去宠物医院"
NEARBY_CATEGORY = "pet"  # 附近宠物店、宠物医院用附近商圈（D-118）的「宠物」分类
