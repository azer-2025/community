"""营销内容（B）：AI 生成的营销配图（B4-52），中台写入，商户端和居民端「周边好店」看。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="营销内容：AI 生成的配图",
    owner="B",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=False,
)
