"""报告解读（A，D-133）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="报告解读：居民拍的体检单、化验单（识别完就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
