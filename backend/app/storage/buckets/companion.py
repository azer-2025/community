"""老人陪伴（D-134）：子女给老人的语音留言。录音由中台收下后写入，前端不直传。"""

from ..kinds import AUDIOS
from . import Bucket

BUCKET = Bucket(
    label="老人陪伴：子女给老人的语音留言",
    owner="A",
    kinds=AUDIOS,
    max_mb=5,  # docs/rules/companion.md
    browser_upload=False,
)
