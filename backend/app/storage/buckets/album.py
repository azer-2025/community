"""AI 相册（A），A2-32 起用。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="AI 相册：居民上传的家庭照片",
    owner="A",
    kinds=IMAGES,
    max_mb=20,
    browser_upload=True,
)
