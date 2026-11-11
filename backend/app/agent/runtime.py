"""对话循环：模型 → 工具调用经网关执行 → 结果交回模型，多轮直到答复（D-013）。"""

import json
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime
from time import perf_counter
from typing import Any

import anyio
from mcp import Client

from ..config import AGENT_MAX_TURNS, AGENT_TIMEOUT_SECONDS
from ..timeutil import CN
from .definition import AgentDef
from .tools import result_text, to_model_tool

WEEKDAYS = "一二三四五六日"


def system_message(prompt: str, now: datetime | None = None) -> dict[str, str]:
    """系统提示词后面带上现在的北京时间：模型自己不知道今天几号，居民说「明天」「下周一」要靠它算日期。"""
    now = (now or datetime.now(CN)).astimezone(CN)
    return {
        "role": "system",
        "content": f"{prompt}\n\n现在是北京时间 {now:%Y-%m-%d %H:%M}，星期{WEEKDAYS[now.weekday()]}。",
    }


# 一句话的调用链编号放在工具调用 _meta 的这个键下，网关记进审计、注入工具上下文（mcp/gateway/server.py 的 TRACE_KEY）
TRACE_KEY = "hys/trace_id"

# 模型调用：(消息, 工具定义) → 模型这一轮的消息。正式用 llm.complete，测试换成假的。
Complete = Callable[[list[dict[str, Any]], list[dict[str, Any]]], Awaitable[dict[str, Any]]]


class TurnLimitError(RuntimeError):
    """模型连续调工具超过上限还没给出答复。"""


@dataclass
class ToolCall:
    name: str
    arguments: str
    result: str
    duration_ms: int = 0  # 经网关调用的耗时；没真调（未授权、参数不合法）为 0


@dataclass
class Reply:
    text: str
    history: list[dict[str, Any]]  # 不含系统提示词的完整对话，下一轮原样传回
    trace_id: str  # 这句话的调用链编号，审计日志按它查这句话调了哪些工具
    tool_calls: list[ToolCall] = field(default_factory=list)


async def model_tools(agent: AgentDef, gateway: Client) -> list[dict[str, Any]]:
    """网关上的工具里挑出智能体允许用的；agent.toml 里写了网关上没有的工具直接报错。"""
    available = {tool.name: tool for tool in (await gateway.list_tools()).tools}
    missing = [name for name in agent.tools if name not in available]
    if missing:
        raise RuntimeError(f"智能体 {agent.key} 的工具在网关上不存在：{', '.join(missing)}")
    return [to_model_tool(available[name]) for name in agent.tools]


async def run_turn(
    agent: AgentDef,
    history: list[dict[str, Any]],
    user_text: str,
    *,
    gateway: Client,
    complete: Complete,
    on_tool_call: Callable[[ToolCall], None] | None = None,
) -> Reply:
    """居民说一句话 → 智能体的答复。最多调 AGENT_MAX_TURNS 次模型，整句限时 AGENT_TIMEOUT_SECONDS 秒。

    这句话触发的工具调用共用一个调用链编号（trace_id）。
    """
    trace_id = uuid.uuid4().hex[:16]
    with anyio.fail_after(AGENT_TIMEOUT_SECONDS):
        tools = await model_tools(agent, gateway)
        messages = [*history, {"role": "user", "content": user_text}]
        calls: list[ToolCall] = []
        for _ in range(AGENT_MAX_TURNS):
            message = await complete([system_message(agent.prompt), *messages], tools)
            messages.append(message)
            if not message.get("tool_calls"):
                return Reply(text=message.get("content") or "", history=messages, trace_id=trace_id, tool_calls=calls)
            for tool_call in message["tool_calls"]:
                call = await execute(agent, gateway, tool_call, trace_id)
                calls.append(call)
                if on_tool_call:
                    on_tool_call(call)
                messages.append({"role": "tool", "tool_call_id": tool_call["id"], "content": call.result})
    raise TurnLimitError(f"模型连续调用工具 {AGENT_MAX_TURNS} 轮仍未答复")


async def execute(agent: AgentDef, gateway: Client, tool_call: dict[str, Any], trace_id: str) -> ToolCall:
    """执行模型发起的一次工具调用。参数不合法、工具未授权时把原因交回模型，让它改正。"""
    name = tool_call["function"]["name"]
    raw = tool_call["function"].get("arguments") or "{}"
    if name not in agent.tools:
        return ToolCall(name, raw, f"工具调用出错：智能体没有授权使用 {name}")
    try:
        arguments = json.loads(raw)
    except json.JSONDecodeError as e:
        return ToolCall(name, raw, f"工具调用出错：参数不是合法的 JSON（{e.msg}）")
    started = perf_counter()
    result = await gateway.call_tool(name, arguments, meta={TRACE_KEY: trace_id})
    return ToolCall(name, raw, result_text(result), round((perf_counter() - started) * 1000))
