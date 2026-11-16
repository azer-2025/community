"""口语陪练（D-135）：孩子按住说话的录音，转成文字后立刻删除（docs/rules/kids_learning.md「口语陪练」）。"""

from ...rules.kids_learning import AUDIO_MAX_MB
from ..kinds import AUDIOS
from . import Bucket

BUCKET = Bucket(
    label="口语陪练：孩子的英语录音（转完文字就删）",
    owner="A",
    kinds=AUDIOS,
    max_mb=AUDIO_MAX_MB,
    browser_upload=True,
)
