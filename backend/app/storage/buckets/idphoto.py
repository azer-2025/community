"""证件照（A，D-132）：居民的自拍（中台从居民上传的照片转存）、生成的证件照、冲印版和形象照。"""

from ...rules.idphoto import PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="证件照：居民自拍、生成的证件照和形象照",
    owner="A",
    kinds=IMAGES,
    max_mb=PHOTO_MAX_MB,
    browser_upload=False,
)
