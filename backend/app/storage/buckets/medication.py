"""用药提醒（A）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="用药提醒：居民拍的药盒、药单",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
