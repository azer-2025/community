"""AI 办公助手（A）：会议录音（分片直传）和转码后的转写用音频（中台写入）。"""

from ..kinds import AUDIOS, VIDEOS
from . import Bucket

BUCKET = Bucket(
    label="AI 办公助手：会议录音和转码后的音频",
    owner="A",
    kinds=AUDIOS + VIDEOS,
    max_mb=2000,  # docs/rules/office.md
    browser_upload=True,
)
