"""图像生成（A1-44）：文生图走 OpenAI 兼容中转的 Images API；图生图、人像风格重绘、图生视频仍用通义万相
（百炼异步任务：提交 → 轮询 → 拿结果地址，24 小时有效）。

输入图片以 Base64 data URI 传（万相图生图、图生视频支持），不需要先上传。
"""

from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from ..config import AI_IMAGE_MODEL
from . import client, relay
from .pricing import (
    IMAGE_EDIT_MODEL,
    IMAGE_TO_VIDEO_MODEL,
    STYLE_REPAINT_MODEL,
    image_cost,
    video_cost,
)

IMAGE_TIMEOUT, IMAGE_POLL = 180.0, 3.0
VIDEO_TIMEOUT, VIDEO_POLL = 600.0, 10.0
EDIT_FUNCTIONS = ("description_edit", "stylization_all", "remove_watermark", "super_resolution", "colorization")
# 人像风格重绘的预置风格编号 → 名字（-1「参考图风格」要另传风格图，没开放）
PORTRAIT_STYLES = {
    0: "复古漫画",
    1: "3D童话",
    2: "二次元",
    3: "小清新",
    4: "未来科技",
    5: "国画古风",
    6: "将军百战",
    7: "炫彩卡通",
    8: "清雅国风",
    9: "喜迎新年",
    14: "国风工笔",
    15: "恭贺新禧",
    30: "童话世界",
    31: "黏土世界",
    32: "像素世界",
    33: "冒险世界",
    34: "日漫世界",
    35: "3D世界",
    36: "二次元世界",
    37: "手绘世界",
    38: "蜡笔世界",
    39: "冰箱贴世界",
    40: "吧唧世界",
}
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
    """文字描述 → 图片（中转的 OpenAI Images API）。size 写成「宽*高」，n 为 1～4 张。"""
    with client.metered(db, "text_to_image", AI_IMAGE_MODEL, caller) as usage:
        urls = relay.images(http, prompt, model=AI_IMAGE_MODEL, size=size.replace("*", "x"), n=n)
        usage.images = len(urls)
        usage.cost_yuan = image_cost(AI_IMAGE_MODEL, usage.images)
    return ImageResult(urls, usage.cost_yuan)


def edit_image(
    http: httpx.Client,
    db: Session,
    image: Path,
    prompt: str,
    *,
    function: str = "description_edit",
    strength: float = 0.5,
    n: int = 1,
    upscale_factor: int | None = None,
    caller: str = "cli",
) -> ImageResult:
    """按文字要求改图（图生图）。function 默认「按描述修改」，也可以整体换风格、去水印、高清放大、黑白上色。

    strength 是修改幅度（0～1，只对按描述修改、整体换风格有效）：默认 0.5 改动很小，要去掉或换掉画面里的东西用 0.8 以上。
    upscale_factor 是高清放大的倍数（1～4，只对 super_resolution 有效；不传是 1，只变清楚不变大）。
    """
    if function not in EDIT_FUNCTIONS:
        raise ValueError(f"function 只能是 {EDIT_FUNCTIONS}")
    if not 0 <= strength <= 1:
        raise ValueError("strength 要在 0～1 之间")
    parameters: dict = {"n": n}
    if function in ("description_edit", "stylization_all"):
        parameters["strength"] = strength
    if upscale_factor is not None:
        if function != "super_resolution" or not 1 <= upscale_factor <= 4:
            raise ValueError("upscale_factor 只对 super_resolution 有效，要在 1～4 之间")
        parameters["upscale_factor"] = upscale_factor
    body = {
        "model": IMAGE_EDIT_MODEL,
        "input": {"function": function, "prompt": prompt, "base_image_url": client.image_data_uri(image)},
        "parameters": parameters,
    }
    return _images(
        http, db, "image_edit", IMAGE_EDIT_MODEL, "/api/v1/services/aigc/image2image/image-synthesis", body, caller
    )


def style_repaint(
    http: httpx.Client, db: Session, image: Path, style_index: int, *, caller: str = "cli"
) -> ImageResult:
    """人像照片 → 预置风格（卡通头像用），不用写提示词，一次出 1 张，长相、发型、衣服基本保留。

    照片宽高 256～5760、长短边不超过 2:1、不超过 10MB，脸要清楚；出图保持原比例，短边 1536 像素。
    """
    if style_index not in PORTRAIT_STYLES:
        raise ValueError(f"style_index 只能是 {sorted(PORTRAIT_STYLES)}")
    body = {
        "model": STYLE_REPAINT_MODEL,
        "input": {"image_url": client.image_data_uri(image), "style_index": style_index},
    }
    return _images(
        http,
        db,
        "style_repaint",
        STYLE_REPAINT_MODEL,
        "/api/v1/services/aigc/image-generation/generation",
        body,
        caller,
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
