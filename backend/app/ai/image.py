"""图像生成（A1-44）：通义万相文生图、图生图、图生视频。都是异步任务：提交 → 轮询 → 拿结果地址（24 小时有效）。

输入图片以 Base64 data URI 传（万相图生图、图生视频支持），不需要先上传。
"""

from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from . import client
from .pricing import IMAGE_EDIT_MODEL, IMAGE_TO_VIDEO_MODEL, TEXT_TO_IMAGE_MODEL, image_cost, video_cost

IMAGE_TIMEOUT, IMAGE_POLL = 180.0, 3.0
VIDEO_TIMEOUT, VIDEO_POLL = 600.0, 10.0
EDIT_FUNCTIONS = ("description_edit", "stylization_all", "remove_watermark", "super_resolution", "colorization")
RESOLUTIONS = ("480P", "720P")  # 1080P 单价没查到，先不开放（见 pricing.py）


@dataclass
class ImageResult:
    urls: list[str]
    cost_yuan: float


@dataclass
class VideoResult:
    url: str
    seconds: float
    cost_yuan: float


def _images(http: httpx.Client, db: Session, capability: str, model: str, path: str, body: dict, caller: str):
    with client.metered(db, capability, model, caller) as usage:
        result = client.submit_and_wait(http, path, body, timeout=IMAGE_TIMEOUT, interval=IMAGE_POLL)
        usage.images = result["usage"]["image_count"]
        usage.cost_yuan = image_cost(model, usage.images)
        failed = [r for r in result["output"]["results"] if "url" not in r]
        if failed:  # 部分图片失败：成功的照样计费，失败的报出来
            raise client.AiError(f"{len(failed)} 张没生成出来：{failed[0].get('code')}: {failed[0].get('message')}")
        urls = [r["url"] for r in result["output"]["results"]]
    return ImageResult(urls, usage.cost_yuan)


def text_to_image(
    http: httpx.Client, db: Session, prompt: str, *, size: str = "1024*1024", n: int = 1, caller: str = "cli"
) -> ImageResult:
    """文字描述 → 图片。size 写成「宽*高」，n 为 1～4 张。"""
    body = {"model": TEXT_TO_IMAGE_MODEL, "input": {"prompt": prompt}, "parameters": {"size": size, "n": n}}
    return _images(
        http, db, "text_to_image", TEXT_TO_IMAGE_MODEL, "/api/v1/services/aigc/text2image/image-synthesis", body, caller
    )


def edit_image(
    http: httpx.Client,
    db: Session,
    image: Path,
    prompt: str,
    *,
    function: str = "description_edit",
    strength: float = 0.5,
    n: int = 1,
    caller: str = "cli",
) -> ImageResult:
    """按文字要求改图（图生图）。function 默认「按描述修改」，也可以整体换风格、去水印、高清放大、黑白上色。

    strength 是修改幅度（0～1，只对按描述修改、整体换风格有效）：默认 0.5 改动很小，要去掉或换掉画面里的东西用 0.8 以上。
    """
    if function not in EDIT_FUNCTIONS:
        raise ValueError(f"function 只能是 {EDIT_FUNCTIONS}")
    if not 0 <= strength <= 1:
        raise ValueError("strength 要在 0～1 之间")
    parameters: dict = {"n": n}
    if function in ("description_edit", "stylization_all"):
        parameters["strength"] = strength
    body = {
        "model": IMAGE_EDIT_MODEL,
        "input": {"function": function, "prompt": prompt, "base_image_url": client.image_data_uri(image)},
        "parameters": parameters,
    }
    return _images(
        http, db, "image_edit", IMAGE_EDIT_MODEL, "/api/v1/services/aigc/image2image/image-synthesis", body, caller
    )


def image_to_video(
    http: httpx.Client, db: Session, image: Path, prompt: str, *, resolution: str = "480P", caller: str = "cli"
) -> VideoResult:
    """以图片为首帧生成 5 秒视频（wan2.2-i2v-flash 固定 5 秒、无声）。"""
    if resolution not in RESOLUTIONS:
        raise ValueError(f"resolution 只能是 {RESOLUTIONS}")
    body = {
        "model": IMAGE_TO_VIDEO_MODEL,
        "input": {"prompt": prompt, "img_url": client.image_data_uri(image)},
        "parameters": {"resolution": resolution},
    }
    with client.metered(db, "image_to_video", IMAGE_TO_VIDEO_MODEL, caller) as usage:
        result = client.submit_and_wait(
            http,
            "/api/v1/services/aigc/video-generation/video-synthesis",
            body,
            timeout=VIDEO_TIMEOUT,
            interval=VIDEO_POLL,
        )
        usage.seconds = float(result["usage"]["duration"])
        usage.cost_yuan = video_cost(IMAGE_TO_VIDEO_MODEL, usage.seconds, int(result["usage"]["SR"]))
        url = result["output"]["video_url"]
    return VideoResult(url, usage.seconds, usage.cost_yuan)
