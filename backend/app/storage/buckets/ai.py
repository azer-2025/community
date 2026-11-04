"""多模态模型（A），由中台写入。"""

from ..kinds import AUDIOS, IMAGES, VIDEOS
from . import Bucket

BUCKET = Bucket(
    label="多模态模型：生成的图片、视频，待识别的录音",
    owner="A",
    kinds=IMAGES + VIDEOS + AUDIOS,
    max_mb=200,
    browser_upload=False,
)
