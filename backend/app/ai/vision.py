"""看图/OCR：ICTrek 或原百炼配置，图片以 Base64 data URI 传。"""

import base64
from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from .. import config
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


def ictrek_available() -> bool:
    return config.AI_PROVIDER == "ictrek" and bool(config.ICTREK_API_KEY and config.ICTREK_VISION_MODEL)


def available() -> bool:
    return ictrek_available() or (config.AI_PROVIDER == "legacy" and bool(config.DASHSCOPE_API_KEY))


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
    use_ictrek = config.AI_PROVIDER == "ictrek"
    if use_ictrek and not ictrek_available():
        raise client.AiError("未配置 ICTrek 看图服务")
    if use_ictrek:
        model = config.ICTREK_VISION_MODEL
    payload = {"model": model, "messages": [{"role": "user", "content": content}]}
    with client.metered(db, capability, model, caller) as usage:
        if use_ictrek:
            response = http.post(
                f"{config.ICTREK_BASE_URL}/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {config.ICTREK_API_KEY}"},
                follow_redirects=False,
            )
            response.raise_for_status()
            body = response.json()
        else:
            body = client.post(http, "/compatible-mode/v1/chat/completions", payload)
        tokens = body.get("usage") or {}
        usage.input_tokens = int(tokens.get("prompt_tokens") or 0)
        usage.output_tokens = int(tokens.get("completion_tokens") or 0)
        if not use_ictrek:
            usage.cost_yuan = token_cost(model, usage.input_tokens, usage.output_tokens)
        # ICTrek rates depend on the account; do not apply Aliyun's model pricing.
        text = body["choices"][0]["message"]["content"]
        if not isinstance(text, str):
            raise client.AiError("看图服务未返回可用文本")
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
