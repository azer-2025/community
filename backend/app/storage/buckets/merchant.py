"""商户入驻（B）：营业执照照片，商户端申请入驻时直传（B2-33），后台审核时看（B2-34）。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="商户入驻：营业执照照片",
    owner="B",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=True,
)
