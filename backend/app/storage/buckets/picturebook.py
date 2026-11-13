"""绘本伴读（D-135）：AI 画的绘本插图，带「AI 生成」标识，由中台写入。"""

from ..kinds import IMAGES
from . import Bucket

BUCKET = Bucket(
    label="绘本伴读：AI 画的绘本插图",
    owner="A",
    kinds=IMAGES,
    max_mb=10,
    browser_upload=False,
)
