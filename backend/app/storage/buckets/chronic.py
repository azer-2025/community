"""慢病管理（A，D-133）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="慢病管理：居民拍的血压计、血糖仪屏幕（识别完就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
