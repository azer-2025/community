"""OpenAI 兼容中转：`ai/` 这一层的同步调用（看图、生图），和推理模型共用 `AI_*` 配置（`config.py`）。

- `chat`（看图 / 文字识别）：图片以 data URI 放进消息里。按 `AI_PROTOCOL` 走 Responses API
  （`POST {AI_BASE_URL}/responses`）或 Chat Completions（`POST {AI_BASE_URL}/chat/completions`），
  中转不认 404/405 时自动换另一个；返回统一成 `{content, input_tokens, output_tokens}`。
- `images`（文生图）：OpenAI Images API `POST {AI_BASE_URL}/images/generations`，返回图片地址；
  中转回 `b64_json` 时转成 `data:` 地址，`ai.client.download` 认得。

重试规则和 `ai/client.py` 一样：连不上、限流 429、服务不可用 503 才重试，读超时等不重试，
避免重复扣费；查任务这种只读操作（这里没有）才 5xx 也重试。
"""

import time
from collections.abc import Callable
from typing import Any

import httpx

from .. import config
from ..config import AI_API_KEY, AI_BASE_URL, AI_IMAGE_MODEL, AI_OCR_MODEL, AI_VISION_MODEL
from .client import AiError

TIMEOUT = httpx.Timeout(120.0, connect=10.0)
ATTEMPTS = 3
BACKOFF_SECONDS = (1.0, 2.0)
sleep: Callable[[float], None] = time.sleep  # 测试里换掉，不真等
PROTOCOLS = ("responses", "chat")
MISSING_KEY = "未设置环境变量 AI_API_KEY（推理模型中转的密钥，不进仓库，见 docs/environments.md）"


class RelayError(AiError):
    """中转返回错误（消息里带中转的原始提示，方便查）。继承 AiError：各服务原来按 AiError 兜底的照旧。"""


def _base() -> str:
    return AI_BASE_URL.rstrip("/")


def _headers() -> dict[str, str]:
    if not AI_API_KEY:
        raise RuntimeError(MISSING_KEY)
    return {"Authorization": f"Bearer {AI_API_KEY}"}


def _error(response: httpx.Response) -> RelayError:
    try:
        body = response.json()
        detail = body.get("error", {}).get("message") if isinstance(body.get("error"), dict) else body.get("message")
        detail = detail or body.get("code") or ""
    except (ValueError, AttributeError):
        detail = response.text[:200]
    return RelayError(f"中转返回 HTTP {response.status_code}（{detail}）")


def _post(http: httpx.Client, url: str, body: dict[str, Any]) -> httpx.Response:
    """发 POST；只在「请求肯定没被处理」时重试（连不上、429、503），其余状态原样返回给调用方判断。"""
    headers = _headers()
    for attempt in range(ATTEMPTS):
        last = attempt == ATTEMPTS - 1
        try:
            response = http.post(url, json=body, headers=headers, timeout=TIMEOUT)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            if last:
                raise
            sleep(BACKOFF_SECONDS[attempt])
            continue
        if response.status_code in (429, 503):
            if last:
                raise _error(response)
            sleep(BACKOFF_SECONDS[attempt])
            continue
        return response
    raise AssertionError("unreachable")


def _responses_input(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """chat 格式的消息 → Responses API 的 input items；content 里的图片转成 input_image。"""
    items: list[dict[str, Any]] = []
    for message in messages:
        role = message.get("role", "user")
        if role == "system":
            continue
        content = message.get("content")
        if isinstance(content, str):
            items.append({"role": role, "content": content})
            continue
        parts: list[dict[str, Any]] = []
        for part in content or []:
            if part.get("type") == "text":
                parts.append({"type": "input_text", "text": part.get("text") or ""})
            elif part.get("type") == "image_url":
                image = part.get("image_url") or {}
                url = image.get("url") if isinstance(image, dict) else image
                parts.append({"type": "input_image", "image_url": url})
        items.append({"role": role, "content": parts})
    return items


def _responses_body(messages: list[dict[str, Any]], model: str) -> dict[str, Any]:
    system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system" and m.get("content"))
    body: dict[str, Any] = {"model": model, "input": _responses_input(messages)}
    if system:
        body["instructions"] = system
    return body


def _from_responses(data: dict[str, Any]) -> dict[str, Any]:
    texts = [
        part.get("text") or ""
        for item in data.get("output") or []
        if item.get("type") == "message"
        for part in item.get("content") or []
        if part.get("type") in ("output_text", "text")
    ]
    usage = data.get("usage") or {}
    return {
        "content": "".join(texts),
        "input_tokens": int(usage.get("input_tokens") or 0),
        "output_tokens": int(usage.get("output_tokens") or 0),
    }


def _from_chat(data: dict[str, Any]) -> dict[str, Any]:
    message = data["choices"][0]["message"]
    usage = data.get("usage") or {}
    return {
        "content": message.get("content") or "",
        "input_tokens": int(usage.get("prompt_tokens") or 0),
        "output_tokens": int(usage.get("completion_tokens") or 0),
    }


def chat(http: httpx.Client, messages: list[dict[str, Any]], *, model: str | None = None) -> dict[str, Any]:
    """看图 / 文字识别：返回中转的回复文字和 Token 用量。"""
    model = model or AI_VISION_MODEL
    protocol = config.AI_PROTOCOL if config.AI_PROTOCOL in PROTOCOLS else "responses"
    problems: list[str] = []
    for name in (protocol, *[p for p in PROTOCOLS if p != protocol]):
        if name == "responses":
            url, body = f"{_base()}/responses", _responses_body(messages, model)
        else:
            url, body = f"{_base()}/chat/completions", {"model": model, "messages": messages}
        response = _post(http, url, body)
        if response.status_code in (404, 405):
            problems.append(f"{name} 协议：{url} 返回 {response.status_code}")
            continue
        if response.status_code >= 400:
            raise _error(response)
        data = response.json()
        return _from_responses(data) if name == "responses" else _from_chat(data)
    raise RelayError(f"中转两种协议都调不通（{'；'.join(problems)}）")


def images(
    http: httpx.Client, prompt: str, *, model: str | None = None, size: str = "1024x1024", n: int = 1
) -> list[str]:
    """文生图：OpenAI Images API，返回每张图的地址（http 链接或 data: 地址）。size 写成「宽x高」。"""
    model = model or AI_IMAGE_MODEL
    body = {"model": model, "prompt": prompt, "n": n, "size": size.replace("*", "x")}
    response = _post(http, f"{_base()}/images/generations", body)
    if response.status_code >= 400:
        raise _error(response)
    items = response.json().get("data") or []
    urls: list[str] = []
    for item in items:
        if item.get("b64_json"):
            urls.append(f"data:image/png;base64,{item['b64_json']}")
        elif item.get("url"):
            urls.append(item["url"])
    if not urls:
        raise RelayError("中转没有返回图片")
    return urls


def vision_model() -> str:
    return AI_VISION_MODEL


def ocr_model() -> str:
    return AI_OCR_MODEL
