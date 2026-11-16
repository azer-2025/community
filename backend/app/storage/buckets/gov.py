"""社区治理（D-147）：随手拍报事的照片、工作人员办结照片（压成大图、缩略图）。"""

from ...rules.gov import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="社区治理：报事照片、办结照片",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
