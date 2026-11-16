"""家族回忆录（A，D-132）：章节配的老照片，由中台从居民上传的照片或 AI 相册转存。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="家族回忆录：章节配的老照片",
    owner="A",
    kinds=IMAGES,
    max_mb=20,
    browser_upload=False,
)
