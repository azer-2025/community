"""社区招聘规则（docs/rules/career.md，D-136、D-148）：简历、简历优化、社区发布的岗位、投递与社区跟进、求职意向登记、模拟面试。

居民端目录是 services/jobs/；后端域叫 career，因为 jobs 已经是定时任务框架（D-119）。
D-148 起站在社区的角度：岗位都由社区发布并核实（社区岗位、周边商户、居民家里、写字楼企业四类来源），
联系方式一律通过社区转达、不露手机号，投递后由社区招聘专员跟进。
"""

# 简历
RESUME_MAX = 5000  # 字
PHOTO_MAX_MB = 10  # 拍简历的照片，识别完就删
TARGET_MAX = 40  # 想找的方向

# 岗位来源（谁要人）：社区发布时选
PUBLISHER_KINDS = {
    "community": "社区岗位",  # 居委会、物业、网格员、社区食堂、保洁保安
    "shop": "周边商户",
    "family": "居民家里",  # 保姆、钟点工、家教、陪护，社区上门核实过
    "enterprise": "写字楼企业",
}
# 用工类型
WORK_TYPES = {"full": "全职", "part": "兼职", "gig": "临时零工", "volunteer": "志愿补贴"}
RESUME_REQUIRED = ("full",)  # 只有全职要先写简历；兼职、零工、志愿留一句话就能报名
# 薪资按什么算
SALARY_UNITS = ("月", "天", "时", "次")

# 岗位分类
CATEGORIES = (
    "社区服务",
    "家政护理",
    "餐饮零售",
    "行政文员",
    "销售客服",
    "技术开发",
    "设计运营",
    "财务会计",
    "后勤保洁",
    "其他",
)
EDUCATIONS = ("不限", "初中", "高中/中专", "大专", "本科", "硕士及以上")
NEW_DAYS = 7  # 几天内发布的算「本周新发布」
CONTACT_TEXT = "通过社区转达，不露手机号"

# 投递状态：社区招聘专员跟进，只能按下面往后推
APPLICATION_STATUS = {
    "submitted": "已投递",
    "forwarded": "社区已转给用人方",
    "invited": "约面试",
    "hired": "录用",
    "rejected": "未录用",
}
APPLICATION_NEXT = {
    "submitted": ("forwarded", "rejected"),
    "forwarded": ("invited", "rejected"),
    "invited": ("hired", "rejected"),
    "hired": (),
    "rejected": (),
}
NOTE_MAX = 200  # 居民给用人方的附言、社区给居民的留言

# 求职意向登记
WISH_MAX = 60  # 想找什么活
INTENT_TIMES = ("工作日白天", "工作日晚上", "周末", "随时都行")
INTENT_RANGES = ("小区里", "步行 15 分钟内", "坐车也行")
INTENT_PUSH_MAX = 20  # 社区最多给一个人推荐几条

# 模拟面试
INTERVIEW_QUESTIONS = 5  # 每场几道题
SCORE_MAX = 10  # 每题和总评满分
ANSWER_MAX = 1000
AUDIO_MAX_MB = 10  # 语音回答一段录音
INTERVIEWS_KEEP = 30  # 列表里留最近几场

# 社区哪些后台账号能发布岗位、跟进投递（一期没有单独的「社区招聘专员」角色，由物业管家、网格员、物业客服兼）
STAFF_ROLES = ("manager", "grid", "cs")
