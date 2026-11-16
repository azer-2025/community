"""营养菜谱（D-131）：居民拍的冰箱照片，认完就删。"""

from ...rules.recipes import FRIDGE_PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="营养菜谱：居民拍的冰箱照片（认完就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=FRIDGE_PHOTO_MAX_MB,
    browser_upload=True,
)
