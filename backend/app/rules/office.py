"""AI 办公助手规则（docs/rules/office.md）：会议录音的上传、转码、转写。来源 docs/services.md、D-106。"""

# 录音上传（A2-60）
# 录音格式按扩展名认（浏览器报的类型五花八门：audio/x-m4a、audio/x-wav…），值是存储里的类型和中文名
AUDIO_TYPES = {
    ".wav": ("audio/wav", "WAV"),
    ".mp3": ("audio/mpeg", "MP3"),
    ".m4a": ("audio/mp4", "M4A"),
    ".mp4": ("video/mp4", "MP4"),
}
FILE_MAX_MB = 2000  # 单个录音，和 office 桶一致。1 小时双声道 WAV 约 600 MB；stored_file.size 是 32 位整数
MAX_HOURS = 4  # 录音最长
PART_MB = 8  # 分片大小（存储端要求除最后一片外不小于 5 MB）
PARALLEL = 3  # 同时传几片
PART_LINK_MINUTES = 60  # 分片上传链接的有效期，过期了页面重新要

# 转写（A2-61）
SAMPLE_RATE = 16000  # 转码成单声道 16 kHz 再转写：区分说话人只支持单声道
SPEAKERS_MIN, SPEAKERS_MAX = 2, 10  # 上传时可以填说话人数，不填自动判断
TITLE_MAX = 60
