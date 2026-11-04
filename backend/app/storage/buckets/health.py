"""AI 问诊（A）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="AI 问诊：居民拍的症状、检查单照片",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
