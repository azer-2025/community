"""宠物管家（D-131）：宠物照片（压成大图、缩略图，只给同户成员看）。"""

from ...rules.pets import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="宠物管家：宠物照片",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
