"""邻里社区（A，D-118）：居民发帖、求助直传的照片，中台压好的大图和缩略图。"""

from ...rules.community import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="邻里社区：帖子、求助的照片",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
