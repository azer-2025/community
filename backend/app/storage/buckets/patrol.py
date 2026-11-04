"""视频巡检（A），由中台写入。"""

from ..kinds import IMAGES, VIDEOS
from . import Bucket

BUCKET = Bucket(
    label="视频巡检：巡检事件的截图和片段",
    owner="A",
    kinds=IMAGES + VIDEOS,
    max_mb=100,
    browser_upload=False,
)
