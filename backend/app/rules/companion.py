"""老人陪伴规则（docs/rules/companion.md，D-134）：陪伴聊天、情绪打标、连着低落告诉家属、读报、听戏、子女留言。"""

# 陪伴聊天：按住说话 → 录音转文字 → 晚辈口吻回复，浏览器朗读
CHAT_TEXT_MAX = 300  # 一句最多几个字
HISTORY_TURNS = 10  # 回复时带最近几句做上下文
VOICE_SECONDS_MAX = 60  # 按住说话一次最长
VOICE_MB_MAX = 5  # 一段录音最大
AUDIO_TYPES = ("audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav")  # 浏览器录出来的格式
AUDIO_SUFFIX = {
    "audio/webm": ".webm",
    "audio/mp4": ".m4a",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
}

# 情绪打标：每次老人说完，模型给这一句打一个情绪
MOODS = {"happy": "开心", "calm": "平稳", "low": "低落", "lonely": "孤独"}
LOW_MOODS = ("low", "lonely")
LOW_STREAK = 3  # 最近连着几句低落或孤独，告诉家属
ALERT_GAP_HOURS = 24  # 告诉过家属后这么久内不再重复提醒
FAMILY_CHANNELS = ("app",)
REPORT_DAYS = 7  # 家属看的情绪周报：最近几天

# 读报：今天的社区通知 + 生活常识，一天生成一次
PAPER_NOTICES = 3  # 带最近几条社区通知
PAPER_TIPS = 2  # 再讲几条生活常识

# 子女留言
MESSAGE_TEXT_MAX = 200
MESSAGE_KEEP_DAYS = 30  # 老人这边显示最近几天的留言
