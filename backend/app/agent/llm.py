"""推理模型：DeepSeek API（OpenAI 兼容的 /chat/completions，D-009）。"""

import time
from typing import Any

import httpx

from ..ai import meter
from ..config import DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL


async def complete(
    http: httpx.AsyncClient, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
) -> dict[str, Any]:
    """发一轮对话，返回模型这一轮的消息（可能带 tool_calls）。HTTP 出错直接抛出。

    外面套了 `ai.meter.meter(db, caller=…)` 时，这次调用的 Token、耗时、成败和费用会记进 `ai_call`（D-243）；
    没套就只发请求不记账（命令行、评测脚本）。记账失败不影响业务，见 `meter.record`。
    """
    if not DEEPSEEK_API_KEY:
        raise RuntimeError("未设置环境变量 DEEPSEEK_API_KEY（密钥不进仓库，见 docs/environments.md）")
    body: dict[str, Any] = {
        "model": DEEPSEEK_MODEL,
        "messages": messages,
        "thinking": {"type": "disabled"},  # 非思考模式：快、便宜（D-009）
    }
    if tools:
        body["tools"] = tools
    started = time.monotonic()
    try:
        response = await http.post(
            f"{DEEPSEEK_BASE_URL}/chat/completions",
            json=body,
            headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"},
        )
        response.raise_for_status()
        data = response.json()
    except BaseException as exc:  # 含取消和超时：失败的调用也要记一条，否则账对不上
        meter.record(
            model=DEEPSEEK_MODEL,
            capability="text",
            elapsed_ms=int((time.monotonic() - started) * 1000),
            ok=False,
            error=f"{type(exc).__name__}: {exc}",
        )
        raise
    usage = data.get("usage") or {}
    meter.record(
        model=DEEPSEEK_MODEL,
        capability="text",
        elapsed_ms=int((time.monotonic() - started) * 1000),
        ok=True,
        input_tokens=int(usage.get("prompt_tokens") or 0),
        output_tokens=int(usage.get("completion_tokens") or 0),
    )
    return data["choices"][0]["message"]
