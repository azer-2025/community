"""看图与文字识别（A1-43）：百炼千问 VL，OpenAI 兼容接口，图片以 Base64 data URI 传。"""

import base64
from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from . import client
from .pricing import OCR_MODEL, VISION_MODEL, token_cost

# 百炼文档给的「通用文字识别」提示词（原文照抄）；中文提示词会被模型当成「定位文字行」任务，只回坐标
OCR_PROMPT = "Please output only the text content from the image without any additional descriptions or formatting."


@dataclass
class VisionResult:
    text: str
    input_tokens: int
    output_tokens: int
    cost_yuan: float


def _uri(image: Path | bytes | str, mime: str = "image/png") -> str:
    """本地文件、内存里的图片、已经拼好的 data URI → data URI。生成出来的图还没落盘就传 bytes。"""
    if isinstance(image, str):
        return image
    if isinstance(image, bytes):
        return f"data:{mime};base64,{base64.b64encode(image).decode()}"
    return client.image_data_uri(image)


def _chat(
    http: httpx.Client,
    db: Session,
    capability: str,
    model: str,
    images: list[Path | bytes | str],
    prompt: str,
    caller: str,
):
    content = [{"type": "image_url", "image_url": {"url": _uri(image)}} for image in images]
    content.append({"type": "text", "text": prompt})
    with client.metered(db, capability, model, caller) as usage:
        body = client.post(
            http,
            "/compatible-mode/v1/chat/completions",
            {"model": model, "messages": [{"role": "user", "content": content}]},
        )
        usage.input_tokens = body["usage"]["prompt_tokens"]
        usage.output_tokens = body["usage"]["completion_tokens"]
        usage.cost_yuan = token_cost(model, usage.input_tokens, usage.output_tokens)
        text = body["choices"][0]["message"]["content"]
    return VisionResult(text, usage.input_tokens, usage.output_tokens, usage.cost_yuan)


def describe(http: httpx.Client, db: Session, image: Path, prompt: str, *, caller: str = "cli") -> VisionResult:
    """看图回答问题，如「这是什么药，怎么吃」「照片里哪里坏了」。"""
    return _chat(http, db, "vision", VISION_MODEL, [image], prompt, caller)


def describe_bytes(
    http: httpx.Client, db: Session, image: bytes, prompt: str, *, caller: str = "cli", mime: str = "image/png"
) -> VisionResult:
    """看图，但图在内存里（刚生成的配图还没落盘就校验）。"""
    return _chat(http, db, "vision", VISION_MODEL, [_uri(image, mime)], prompt, caller)


def describe_many(
    http: httpx.Client, db: Session, images: list[Path], prompt: str, *, caller: str = "cli"
) -> VisionResult:
    """几张图一起看，回答一个问题，如药盒正面加写着用法用量的那一面（用药提醒 A2-50）。"""
    return _chat(http, db, "vision", VISION_MODEL, images, prompt, caller)


def ocr(http: httpx.Client, db: Session, image: Path, *, caller: str = "cli") -> VisionResult:
    """识别图中全部文字。"""
    return _chat(http, db, "ocr", OCR_MODEL, [image], OCR_PROMPT, caller)
