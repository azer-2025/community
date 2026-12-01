"""看图与文字识别（A1-43）：走 OpenAI 兼容中转（`AI_*` 配置），图片以 Base64 data URI 传。

原来用百炼千问 VL；现在按 `AI_PROTOCOL` 走 Responses API 或 Chat Completions（`ai/relay.py`），
模型默认和推理模型同一个，可用 `AI_VISION_MODEL` / `AI_OCR_MODEL` 单独指定。
"""

from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from ..config import AI_OCR_MODEL, AI_VISION_MODEL
from . import client, relay
from .pricing import token_cost

# 中转文字识别模型给的提示词（照百炼文档原话，中文提示词会被当成「定位文字行」任务、只回坐标）
OCR_PROMPT = "Please output only the text content from the image without any additional descriptions or formatting."


@dataclass
class VisionResult:
    text: str
    input_tokens: int
    output_tokens: int
    cost_yuan: float


def _chat(
    http: httpx.Client, db: Session, capability: str, model: str, images: list[Path], prompt: str, caller: str
) -> VisionResult:
    content: list[dict] = [
        {"type": "image_url", "image_url": {"url": client.image_data_uri(image)}} for image in images
    ]
    content.append({"type": "text", "text": prompt})
    with client.metered(db, capability, model, caller) as usage:
        result = relay.chat(http, [{"role": "user", "content": content}], model=model)
        usage.input_tokens = result["input_tokens"]
        usage.output_tokens = result["output_tokens"]
        usage.cost_yuan = token_cost(model, usage.input_tokens, usage.output_tokens)
    return VisionResult(result["content"], usage.input_tokens, usage.output_tokens, usage.cost_yuan)


def describe(http: httpx.Client, db: Session, image: Path, prompt: str, *, caller: str = "cli") -> VisionResult:
    """看图回答问题，如「这是什么药，怎么吃」「照片里哪里坏了」。"""
    return _chat(http, db, "vision", AI_VISION_MODEL, [image], prompt, caller)


def describe_many(
    http: httpx.Client, db: Session, images: list[Path], prompt: str, *, caller: str = "cli"
) -> VisionResult:
    """几张图一起看，回答一个问题，如药盒正面加写着用法用量的那一面（用药提醒 A2-50）。"""
    return _chat(http, db, "vision", AI_VISION_MODEL, images, prompt, caller)


def ocr(http: httpx.Client, db: Session, image: Path, *, caller: str = "cli") -> VisionResult:
    """识别图中全部文字。"""
    return _chat(http, db, "ocr", AI_OCR_MODEL, [image], OCR_PROMPT, caller)
