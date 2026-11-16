"""接单赚钱（A，D-149）：手艺人主页的本人照片、作品、资质证书，居民直传原图，中台压好的大图和缩略图。"""

from ...rules.opc import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="接单赚钱：手艺人的本人照片、作品、资质证书",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=True,
)
