"""AI 绘画（B）：居民直传的照片，中台写入的生成作品（头像、贺卡）。"""

from ...rules.drawing import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="AI 绘画：居民上传的照片、生成的头像和贺卡",
    owner="B",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
