"""附近商圈（A，D-118）：店铺照片、居民评价直传的照片，中台压好的大图和缩略图。"""

from ...rules.nearby import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="附近商圈：店铺照片、评价照片",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
