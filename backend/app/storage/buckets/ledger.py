"""家庭账本（D-131）：居民拍的购物小票，认完就删。"""

from ...rules.ledger import RECEIPT_PHOTO_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="家庭账本：居民拍的购物小票（认完就删）",
    owner="A",
    kinds=IMAGES,
    max_mb=RECEIPT_PHOTO_MAX_MB,
    browser_upload=True,
)
