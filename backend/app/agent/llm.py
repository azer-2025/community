"""推理模型：OpenAI 兼容中转（D-009 起用 DeepSeek API，现在换成中转；地址、密钥、模型名、协议见 `config.AI_*`）。

对上层只暴露一个约定（`agent/runtime.py` 和各服务里的 `_complete` 都按这个写）：
- 入参：chat 格式的 `messages`（system / user / assistant / tool）和 chat 格式的 `tools`；
- 返回：chat 格式的 assistant 消息，可能带 `tool_calls`（OpenAI function calling）。

`AI_PROTOCOL` 选协议：
- `responses`：OpenAI Responses API（`POST {AI_BASE_URL}/responses`）。messages 转成 input items、工具定义转成
  扁平格式，返回的 output 再转回上面的 assistant 消息；
- `chat`：OpenAI Chat Completions（`POST {AI_BASE_URL}/chat/completions`），原样发、原样收。

中转不认配置的协议时（404 / 405）自动换另一个再试一次，免得协议选错整个项目都用不了；
两个都不通才报错，错误里带两种协议各自的原因。
"""

import logging
from typing import Any

import httpx

from .. import config
from ..config import DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL

logger = logging.getLogger(__name__)

PROTOCOLS = ("responses", "chat")
MISSING_KEY = "未设置环境变量 AI_API_KEY（推理模型中转的密钥，不进仓库，见 docs/environments.md）"


class WrongProtocol(RuntimeError):
    """中转没有这个协议的接口（404 / 405），换另一个协议再试。"""


def _base() -> str:
    return DEEPSEEK_BASE_URL.rstrip("/")


def _tool_json(tool: dict[str, Any]) -> dict[str, Any]:
    """chat 格式的工具定义 → Responses API 的扁平格式；已经是扁平格式的原样用。"""
    fn = tool.get("function") or tool
    out: dict[str, Any] = {"type": "function", "name": fn.get("name", "")}
    if fn.get("description"):
        out["description"] = fn["description"]
    if fn.get("parameters") is not None:
        out["parameters"] = fn["parameters"]
    return out


def _responses_input(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """chat 格式的多轮消息 → Responses API 的 input items（system 走 instructions，不放进 input）。"""
    items: list[dict[str, Any]] = []
    for message in messages:
        role = message.get("role")
        if role == "system":
            continue
        if role == "tool":
            items.append(
                {
                    "type": "function_call_output",
                    "call_id": message.get("tool_call_id", ""),
                    "output": message.get("content") or "",
                }
            )
        elif role == "assistant":
            if message.get("content"):
                items.append({"role": "assistant", "content": message["content"]})
            # 上一轮调过的工具按 function_call 项回传，模型才知道自己调过什么、结果对应哪一次
            for call in message.get("tool_calls") or []:
                fn = call.get("function") or {}
                items.append(
                    {
                        "type": "function_call",
                        "call_id": call.get("id", ""),
                        "name": fn.get("name", ""),
                        "arguments": fn.get("arguments") or "{}",
                    }
                )
        else:
            items.append({"role": "user", "content": message.get("content") or ""})
    return items


def _responses_body(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
    system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system" and m.get("content"))
    body: dict[str, Any] = {"model": DEEPSEEK_MODEL, "input": _responses_input(messages)}
    if system:
        body["instructions"] = system
    if tools:
        body["tools"] = [_tool_json(tool) for tool in tools]
    return body


def _from_responses(data: dict[str, Any]) -> dict[str, Any]:
    """Responses API 的 output → chat 格式的 assistant 消息（运行时和各服务只认这个格式）。"""
    texts: list[str] = []
    calls: list[dict[str, Any]] = []
    for item in data.get("output") or []:
        kind = item.get("type")
        if kind == "function_call":
            calls.append(
                {
                    "id": item.get("call_id") or item.get("id") or "",
                    "type": "function",
                    "function": {"name": item.get("name") or "", "arguments": item.get("arguments") or "{}"},
                }
            )
        elif kind == "message":
            for part in item.get("content") or []:
                if part.get("type") in ("output_text", "text"):
                    texts.append(part.get("text") or "")
    message: dict[str, Any] = {"role": "assistant", "content": "".join(texts) or None}
    if calls:
        message["tool_calls"] = calls
    return message


async def _post(
    http: httpx.AsyncClient, protocol: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
) -> dict[str, Any]:
    response: httpx.Response
    if protocol == "responses":
        url = f"{_base()}/responses"
        response = await http.post(
            url, json=_responses_body(messages, tools), headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"}
        )
    else:
        body: dict[str, Any] = {"model": DEEPSEEK_MODEL, "messages": messages}
        if tools:
            body["tools"] = tools
        url = f"{_base()}/chat/completions"
        response = await http.post(url, json=body, headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"})
    if response.status_code in (404, 405):
        raise WrongProtocol(f"{url} 返回 {response.status_code}")
    response.raise_for_status()
    data = response.json()
    if protocol == "responses":
        return _from_responses(data)
    return data["choices"][0]["message"]


async def complete(
    http: httpx.AsyncClient, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
) -> dict[str, Any]:
    """发一轮对话，返回模型这一轮的消息（可能带 tool_calls）。HTTP 出错直接抛出。"""
    if not DEEPSEEK_API_KEY:
        raise RuntimeError(MISSING_KEY)
    protocol = getattr(config, "AI_PROTOCOL", "responses")
    if protocol not in PROTOCOLS:
        protocol = "responses"
    problems: list[str] = []
    for name in (protocol, *[p for p in PROTOCOLS if p != protocol]):
        try:
            return await _post(http, name, messages, tools)
        except WrongProtocol as e:
            problems.append(f"{name} 协议：{e}")
            logger.warning("推理模型中转不支持 %s 协议，换另一个再试：%s", name, e)
    raise RuntimeError(
        f"推理模型中转两种协议都调不通（{'；'.join(problems)}）。"
        "检查 AI_BASE_URL / AI_MODEL 是否正确、AI_PROTOCOL 与该中转支持的协议是否一致"
    )
