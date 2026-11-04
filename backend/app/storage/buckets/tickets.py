"""报修建单（A），A3-20 起用。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="报修照片：居民报修、师傅完工拍的照片",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
