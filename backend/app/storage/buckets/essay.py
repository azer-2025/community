"""作文批改（D-135）：孩子拍的作文照片，认完字就删除（docs/rules/kids_learning.md「作文批改」）。"""

from ...rules.kids_learning import ESSAY_PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="作文批改：孩子拍的作文照片（认完字就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=ESSAY_PHOTO_MAX_MB,
    browser_upload=True,
)
