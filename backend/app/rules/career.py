"""求职规则（docs/rules/career.md，D-136）：简历、简历优化、写字楼岗位、投递、模拟面试。

居民端目录是 services/jobs/；后端域叫 career，因为 jobs 已经是定时任务框架（D-119）。
"""

# 简历
RESUME_MAX = 5000  # 字
PHOTO_MAX_MB = 10  # 拍简历的照片，识别完就删
TARGET_MAX = 40  # 想找的方向

# 岗位分类（写字楼企业发布时选）
CATEGORIES = ("行政文员", "销售客服", "技术开发", "设计运营", "财务会计", "后勤保洁", "其他")
EDUCATIONS = ("不限", "初中", "高中/中专", "大专", "本科", "硕士及以上")

# 投递状态：企业端处理在以后做，一期居民投出去就是「已投递」
APPLICATION_STATUS = {"submitted": "已投递", "viewed": "企业已查看", "invited": "约面试", "rejected": "不合适"}
NOTE_MAX = 200

# 模拟面试
INTERVIEW_QUESTIONS = 5  # 每场几道题
SCORE_MAX = 10  # 每题和总评满分
ANSWER_MAX = 1000
AUDIO_MAX_MB = 10  # 语音回答一段录音
INTERVIEWS_KEEP = 30  # 列表里留最近几场
