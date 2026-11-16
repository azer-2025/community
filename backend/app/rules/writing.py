"""写作翻译规则（docs/rules/writing.md，D-136）：三种模式、写作场景、翻译语言、长度、用量记录。"""

MODES = {"write": "写作", "translate": "翻译", "polish": "润色校对"}

# 写作场景
SCENES = {
    "leave": "请假条",
    "thanks": "感谢信",
    "notice": "通知",
    "moments": "朋友圈文案",
    "speech": "发言稿",
    "apology": "道歉信",
    "application": "申请书",
    "greeting": "祝福语",
}
TONES = {"formal": "正式", "warm": "亲切", "lively": "活泼"}
LENGTHS = {"short": 150, "medium": 400, "long": 800}  # 大约多少字
LENGTH_NAMES = {"short": "短", "medium": "中", "long": "长"}

# 翻译
LANGUAGES = {
    "zh": "中文",
    "en": "英语",
    "ja": "日语",
    "ko": "韩语",
    "fr": "法语",
    "de": "德语",
    "ru": "俄语",
    "es": "西班牙语",
}

# 长度
TEXT_MAX = 3000  # 要翻译、润色的原文
POINTS_MAX = 500  # 写作的要点
PHOTO_MAX_MB = 10  # 拍照翻译的照片，识别完就删

# 用量：一期不收费，按次记 Token；DeepSeek 接口这里不回用量，按字数估算
PRICE_PER_CALL = 0  # 元
TOKENS_PER_CHAR = 0.6  # 一个字约多少 Token
HISTORY_KEEP = 100  # 历史记录列表最多显示多少条
