"""成长伙伴（B）：孩子拍的题目照片，保存 7 天（docs/rules/children.md「数据保存」，到期删除在 B5-47）。"""

from ...rules.children import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="成长伙伴：孩子拍的题目照片（保存 7 天）",
    owner="B",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
