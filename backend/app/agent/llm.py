"""推理模型：DeepSeek API（OpenAI 兼容的 /chat/completions，D-009）。"""

from typing import Any

import httpx

from ..config import DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL


async def complete(
    http: httpx.AsyncClient, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
) -> dict[str, Any]:
    """发一轮对话，返回模型这一轮的消息（可能带 tool_calls）。HTTP 出错直接抛出。"""
    if not DEEPSEEK_API_KEY:
        raise RuntimeError("未设置环境变量 DEEPSEEK_API_KEY（密钥不进仓库，见 docs/environments.md）")
    body: dict[str, Any] = {
        "model": DEEPSEEK_MODEL,
        "messages": messages,
        "thinking": {"type": "disabled"},  # 非思考模式：快、便宜（D-009）
    }
    if tools:
        body["tools"] = tools
    response = await http.post(
        f"{DEEPSEEK_BASE_URL}/chat/completions",
        json=body,
        headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"},
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]
