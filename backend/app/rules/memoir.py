"""家族回忆录规则（docs/rules/memoir.md，D-132）：章节、口述录音、AI 整理、配照片、印制申请。"""

# 一本书
BOOK_TITLE_MAX = 30
NARRATOR_MAX = 20  # 讲述人，如「爷爷 王建国」
DEFAULT_CHAPTERS = ("童年", "求学", "工作", "成家", "儿孙", "晚年感悟")
CHAPTERS_MAX = 20
CHAPTER_TITLE_MAX = 20

# 口述：浏览器录音上传转文字，也能直接打字
AUDIO_MAX_MB = 20
AUDIO_TYPES = ("webm", "ogg", "m4a", "mp4", "mp3", "wav", "aac")
NOTE_MAX = 2000  # 一段打字口述
RAW_MAX = 20000  # 一章口述原话合计
TEXT_MAX = 20000  # 一章正文

# AI 整理：口述原话 → 通顺的第一人称章节，不编造原话里没有的事
WRITE_MIN_CHARS = 20  # 口述太少（不到这么多字）不整理

# 照片：上传或从 AI 相册选
PHOTOS_PER_CHAPTER = 6
CAPTION_MAX = 40

# 印制成书：一期只登记申请，社区工作人员联系居民，不接印厂、不收钱
PRINT_SIZES = {"a5": "A5 平装", "a4": "A4 精装"}
PRINT_COPIES_MAX = 20
PRINT_STATUSES = {"submitted": "已提交", "contacted": "已联系", "done": "已印好", "cancelled": "已取消"}
