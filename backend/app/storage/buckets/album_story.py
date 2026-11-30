"""Private voice recordings attached to shared family photos."""

from ...rules.album import STORY_MAX_MB
from . import Bucket

BUCKET = Bucket(
    label="家庭共享相册：照片语音故事", owner="A", kinds=("audio/mpeg",), max_mb=STORY_MAX_MB, browser_upload=False
)
