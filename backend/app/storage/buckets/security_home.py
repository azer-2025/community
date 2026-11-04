"""家庭安防（A），设备事件由中台写入。"""

from ..kinds import IMAGES, VIDEOS
from . import Bucket

BUCKET = Bucket(
    label="家庭安防：摄像头告警抓拍的图片和短视频",
    owner="A",
    kinds=IMAGES + VIDEOS,
    max_mb=50,
    browser_upload=False,
)
