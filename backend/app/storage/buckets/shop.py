"""AI 店长（B）：商户拍的商品照片（D-225），中台压成大图、缩略图写入，商户端「商品管理」和居民端「周边好店」看。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="AI 店长：商品照片",
    owner="B",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=False,
)
