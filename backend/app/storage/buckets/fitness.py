"""健身教练（A，D-133）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="健身教练：居民拍的动作照片（看完就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
