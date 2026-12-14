"""ICTrek 的 OpenAI Responses 适配。"""

import time
from typing import Any

import httpx

from .. import config

SYSTEM_PROMPT = """你是汉阳澍数字社区的 AI 会话助手。
- 用简体中文回答，先给结论，再给必要步骤；不知道就直说，不编造社区通知、费用、政策或办理结果。
- 需要居民资料、账单或工单的操作，引导居民打开对应服务页，不声称已经代居民完成。
- 医疗、法律等内容只提供一般信息，提示重要事项向专业人员确认；紧急情况提醒联系 120、110 或物业值班。
- 不泄露其他居民的信息，不要求居民发送验证码、密码、银行卡号或身份证完整号码。
"""
ICTREK_CONNECT_TIMEOUT = 5.0


class UpstreamError(RuntimeError):
    """上游模型不可用；message 可展示给居民。"""

    def __init__(self, message: str, *, status: int = 502):
        super().__init__(message)
        self.status = status


def request_body(messages: list[dict[str, str]]) -> dict[str, Any]:
    if not config.ICTREK_MODEL:
        raise UpstreamError("AI 模型还没配置", status=503)
    return {
        "model": config.ICTREK_MODEL,
        "instructions": SYSTEM_PROMPT,
        "input": [
            {
                "role": message["role"],
                "content": [{"type": "input_text", "text": message["content"]}],
            }
            for message in messages
        ],
        "max_output_tokens": 1_500,
    }


def output_text(data: dict[str, Any]) -> str:
    parts = []
    for item in data.get("output") or []:
        if item.get("type") != "message":
            continue
        for content in item.get("content") or []:
            if content.get("type") == "output_text" and content.get("text"):
                parts.append(str(content["text"]).strip())
    text = "\n\n".join(part for part in parts if part)
    if not text:
        raise UpstreamError("AI 没有返回内容，请重试")
    return text


async def complete(http: httpx.AsyncClient, messages: list[dict[str, str]]) -> dict[str, Any]:
    started = time.monotonic()
    if not config.ICTREK_API_KEY:
        return await dashscope_complete(http, messages, started)
    try:
        response = await http.post(
            f"{config.ICTREK_BASE_URL}/responses",
            json=request_body(messages),
            headers={"Authorization": f"Bearer {config.ICTREK_API_KEY}"},
            timeout=httpx.Timeout(90, connect=ICTREK_CONNECT_TIMEOUT),
        )
    except httpx.HTTPError as exc:
        try:
            return await dashscope_complete(http, messages, started)
        except UpstreamError:
            raise UpstreamError("AI 服务暂时连不上，请重试") from exc
    if response.status_code in (401, 403):
        try:
            return await dashscope_complete(http, messages, started)
        except UpstreamError as exc:
            raise UpstreamError("AI 服务配置有误，请联系管理员", status=503) from exc
    if response.status_code == 429:
        try:
            return await dashscope_complete(http, messages, started)
        except UpstreamError as exc:
            raise UpstreamError("AI 服务忙，请稍后重试", status=429) from exc
    if response.is_error:
        try:
            return await dashscope_complete(http, messages, started)
        except UpstreamError as exc:
            raise UpstreamError("AI 服务暂时不可用，请稍后重试") from exc
    try:
        data = response.json()
        text = output_text(data)
    except (ValueError, TypeError) as exc:
        raise UpstreamError("AI 返回的内容无法读取，请重试") from exc
    usage = data.get("usage") or {}
    return {
        "content": text,
        "model": config.ICTREK_MODEL,
        "usage": {
            "input_tokens": int(usage.get("input_tokens") or 0),
            "output_tokens": int(usage.get("output_tokens") or 0),
        },
        "elapsed_ms": int((time.monotonic() - started) * 1_000),
    }


async def dashscope_complete(http: httpx.AsyncClient, messages: list[dict[str, str]], started: float) -> dict[str, Any]:
    """ICTrek 不可达时走阿里云百炼的 OpenAI 兼容接口，服务端不向居民暴露密钥。"""
    if not config.DASHSCOPE_API_KEY:
        raise UpstreamError("AI 服务还没配置完成", status=503)
    try:
        response = await http.post(
            f"{config.DASHSCOPE_BASE_URL}/compatible-mode/v1/chat/completions",
            json={
                "model": config.DASHSCOPE_TEXT_MODEL,
                "messages": [{"role": "system", "content": SYSTEM_PROMPT}, *messages],
                "max_tokens": 1_500,
            },
            headers={"Authorization": f"Bearer {config.DASHSCOPE_API_KEY}"},
        )
    except httpx.HTTPError as exc:
        raise UpstreamError("AI 服务暂时连不上，请重试") from exc
    if response.status_code in (401, 403):
        raise UpstreamError("AI 服务配置有误，请联系管理员", status=503)
    if response.status_code == 429:
        raise UpstreamError("AI 服务忙，请稍后重试", status=429)
    if response.is_error:
        raise UpstreamError("AI 服务暂时不可用，请稍后重试")
    try:
        data = response.json()
        choice = (data.get("choices") or [])[0]
        text = str((choice.get("message") or {}).get("content") or "").strip()
    except (IndexError, TypeError, ValueError) as exc:
        raise UpstreamError("AI 返回的内容无法读取，请重试") from exc
    if not text:
        raise UpstreamError("AI 没有返回内容，请重试")
    usage = data.get("usage") or {}
    return {
        "content": text,
        "model": config.DASHSCOPE_TEXT_MODEL,
        "usage": {
            "input_tokens": int(usage.get("prompt_tokens") or 0),
            "output_tokens": int(usage.get("completion_tokens") or 0),
        },
        "elapsed_ms": int((time.monotonic() - started) * 1_000),
    }
