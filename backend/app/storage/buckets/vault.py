"""家庭机密证件箱（BE-28）。桶内对象仅保存加密载荷。"""

from ...rules.vault import DOCUMENT_MAX_MB
from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="家庭机密证件箱",
    owner="A",
    kinds=(*IMAGES, "application/pdf"),
    max_mb=DOCUMENT_MAX_MB,
    browser_upload=False,
    encrypted_only=True,
)
