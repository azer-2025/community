"""儿童学习服务规则：口语陪练、作文批改、绘本伴读、学情周报（docs/rules/kids_learning.md，D-135）。

儿童模式、时长、内容安全词表照 rules/children.py，这里只放这几个服务自己的取值。
"""

from .children import GRADES

# ---- 口语陪练 speaking ----
SPEAKING_LEVELS = ("一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "初中")
AUDIO_MAX_SECONDS = 30  # 一次录音
AUDIO_MAX_MB = 2  # 录音文件
SPEAKING_TURNS_MAX = 12  # 一次练习孩子最多说几句
SPEAKING_TEXT_MAX = 200  # 打字说一句
# 分档：档名 → 最低分（从高到低）
SPEAKING_BANDS = {"真棒": 85, "不错": 70, "加油": 0}

# ---- 作文批改 essay ----
ESSAY_GRADES = GRADES
ESSAY_PAGES_MAX = 4
ESSAY_PHOTO_MAX_MB = 10
ESSAY_TEXT_MIN = 50
ESSAY_TEXT_MAX = 3000
ESSAY_TITLE_MAX = 30
ESSAY_BANDS = {"一类文": 90, "二类文": 75, "三类文": 60, "四类文": 0}
MODEL_ESSAY_LABEL = "参考范文"
TOO_SHORT_TEXT = "先自己写完再来批改吧"

# ---- 绘本伴读 picturebook ----
BOOK_AGE_MIN, BOOK_AGE_MAX = 3, 12
BOOK_PAGES_MIN, BOOK_PAGES_MAX = 6, 8
BOOK_PAGE_TEXT_MAX = 120
BOOK_HERO_MAX = 10
BOOK_QUESTIONS = 3
BOOK_SHELF_MAX = 30
BOOK_BLOCKED_TEXT = "这个故事我们换一个吧"

# ---- 学情周报 weekly ----
ORGS_MAX = 3
ORG_KINDS = ("托管", "兴趣班")
ADVICE_COUNT = 3


def band_of(score: int, bands: dict[str, int]) -> str:
    """分数 → 档名：bands 从高到低，取第一个够得着的。"""
    return next(name for name, low in bands.items() if score >= low)
