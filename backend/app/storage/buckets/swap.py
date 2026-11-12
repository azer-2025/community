"""邻里闲置（A，D-132）：闲置照片，由中台从居民上传的照片转存。"""

from ...rules.swap import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="邻里闲置：闲置物品照片",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=False,
)
