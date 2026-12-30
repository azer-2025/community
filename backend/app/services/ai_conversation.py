"""居民 AI 管家会话适配（支持 ICTrek Responses 与百炼 DashScope 双通道 + Function Calling 工具执行）。"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable
from typing import Any

import httpx

from .. import config
from ..timeutil import cn_today
from . import butler_tools

log = logging.getLogger(__name__)
ICTREK_CONNECT_TIMEOUT = 5.0
MAX_TOOL_ROUNDS = 4

ToolRunner = Callable[[str, dict[str, Any]], str]


def _system_prompt(has_tools: bool, lang: str = "zh") -> str:
    today = cn_today().isoformat()
    if lang == "en":
        base = f"""You are the "Smart Butler" AI assistant for Hanyangshu Digital Community. Today is {today} (Beijing Time).
- Reply in natural, friendly English. Give the direct answer first, then essential details. Never fabricate community notices, fees, policies, or results.
- For medical or legal topics, share general information only and advise confirming with professionals; for emergencies, remind the resident to call 120, 110, or property duty staff.
- Never disclose other residents' information, and never ask for verification codes, passwords, bank card numbers, or full ID numbers."""
        if has_tools:
            return (
                base
                + """
- You have real community tools: family plans (create/list), repair tickets (create/list), household ledger (add/summary), unpaid bills query, medication reminders (today/mark taken), and complaints.
- When the resident explicitly asks you to take an action and required fields are provided, **always call the corresponding tool** instead of pretending; if a required field is missing (e.g., expense amount or repair issue), ask 1 brief clarifying question first.
- After a tool succeeds, confirm concisely in English and mention they can tap the action card below to view details."""
            )
        return (
            base
            + "\n- For actions requiring account data, bills, or tickets, guide the resident to open the corresponding service page."
        )

    base = f"""你是汉阳澍数字社区的「澍智管家」AI 助手。今天是 {today}（北京时间）。
- 用简体中文回答，自然亲切、先给结论再给必要细节；不知道就直说，不编造社区通知、费用、政策或办理结果。
- 医疗、法律等内容只提供一般信息，提示重要事项向专业人员确认；紧急情况提醒联系 120、110 或物业值班。
- 不泄露其他居民的信息，不要求居民发送验证码、密码、银行卡号或身份证完整号码。"""
    if has_tools:
        return (
            base
            + """
- 你已接入真实社区工具：家庭规划（新建/查询）、报事报修（建单/查进度）、生活记账（记一笔/查本月）、待缴账单查询、用药提醒查询与打卡、投诉建议提交。
- 当居民明确要求帮你办事（如填家庭规划、记账、报修、投诉、服药打卡、查账单/用药）且关键信息齐备时，**必须直接调用对应工具真实落库**，绝不要只口头答应或编造已完成的单号；若缺少必填关键信息（例如记账没说金额、报修没说具体问题），简短追问 1 句再执行。
- 工具执行成功后，用简洁友好的话告诉居民已经办妥，并自然告知可以点下方卡片查看。"""
        )
    return base + "\n- 需要居民资料、账单或工单的操作，引导居民打开对应服务页，不声称已经代居民完成。"


class UpstreamError(RuntimeError):
    """上游模型不可用；message 可展示给居民。"""

    def __init__(self, message: str, *, status: int = 502):
        super().__init__(message)
        self.status = status


def request_body(messages: list[dict[str, Any]], *, with_tools: bool = False, lang: str = "zh") -> dict[str, Any]:
    if not config.ICTREK_MODEL:
        raise UpstreamError("AI 模型还没配置", status=503)
    body: dict[str, Any] = {
        "model": config.ICTREK_MODEL,
        "instructions": _system_prompt(with_tools, lang),
        "input": messages,
        "max_output_tokens": 1_500,
    }
    if with_tools:
        body["tools"] = butler_tools.responses_tools()
    return body


def output_text(data: dict[str, Any]) -> str:
    parts = []
    for item in data.get("output") or []:
        if item.get("type") != "message":
            continue
        for content in item.get("content") or []:
            if content.get("type") == "output_text" and content.get("text"):
                parts.append(str(content["text"]).strip())
    return "\n\n".join(part for part in parts if part)


def _parse_args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except ValueError:
            pass
    return {}


async def _ictrek_round(
    http: httpx.AsyncClient, input_items: list[dict[str, Any]], *, with_tools: bool, lang: str = "zh"
) -> dict[str, Any]:
    response = await http.post(
        f"{config.ICTREK_BASE_URL}/responses",
        json=request_body(input_items, with_tools=with_tools, lang=lang),
        headers={"Authorization": f"Bearer {config.ICTREK_API_KEY}"},
        timeout=httpx.Timeout(90, connect=ICTREK_CONNECT_TIMEOUT),
    )
    if response.status_code in (401, 403):
        raise UpstreamError("AI 服务配置有误，请联系管理员", status=503)
    if response.status_code == 429:
        raise UpstreamError("AI 服务忙，请稍后重试", status=429)
    if response.is_error:
        raise UpstreamError("AI 服务暂时不可用，请稍后再试")
    try:
        return response.json()
    except (ValueError, TypeError) as exc:
        raise UpstreamError("AI 返回的内容无法读取，请重试") from exc


async def _complete_ictrek(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    started: float,
    tool_runner: ToolRunner | None,
    lang: str = "zh",
) -> dict[str, Any]:
    input_items: list[dict[str, Any]] = [
        {"role": m["role"], "content": [{"type": "input_text", "text": m["content"]}]} for m in messages
    ]
    total_in = 0
    total_out = 0
    with_tools = tool_runner is not None

    for _ in range(MAX_TOOL_ROUNDS + 1):
        data = await _ictrek_round(http, input_items, with_tools=with_tools, lang=lang)
        usage = data.get("usage") or {}
        total_in += int(usage.get("input_tokens") or 0)
        total_out += int(usage.get("output_tokens") or 0)

        outputs = data.get("output") or []
        calls = [item for item in outputs if item.get("type") == "function_call"]
        if calls and tool_runner is not None:
            for item in outputs:
                input_items.append(item)
            for call in calls:
                name = str(call.get("name") or "")
                call_id = str(call.get("call_id") or call.get("id") or "")
                result_str = tool_runner(name, _parse_args(call.get("arguments")))
                input_items.append({"type": "function_call_output", "call_id": call_id, "output": result_str})
            continue

        text = output_text(data)
        if not text:
            raise UpstreamError("AI 没有返回内容，请重试")
        return {
            "content": text,
            "model": config.ICTREK_MODEL,
            "usage": {"input_tokens": total_in, "output_tokens": total_out},
            "elapsed_ms": int((time.monotonic() - started) * 1_000),
        }

    raise UpstreamError("AI 工具调用轮次超限，请重试")


async def complete(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    *,
    tool_runner: ToolRunner | None = None,
    lang: str = "zh",
) -> dict[str, Any]:
    started = time.monotonic()
    if not config.ICTREK_API_KEY:
        return await dashscope_complete(http, messages, started, tool_runner=tool_runner, lang=lang)
    try:
        return await _complete_ictrek(http, messages, started, tool_runner, lang=lang)
    except (httpx.HTTPError, UpstreamError) as exc:
        log.warning("ICTrek failed (%s), falling back to DashScope", exc)
        try:
            return await dashscope_complete(http, messages, started, tool_runner=tool_runner, lang=lang)
        except UpstreamError:
            if isinstance(exc, UpstreamError):
                raise
            raise UpstreamError("AI 服务暂时连不上，请重试") from exc


async def dashscope_complete(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    started: float,
    *,
    tool_runner: ToolRunner | None = None,
    lang: str = "zh",
) -> dict[str, Any]:
    """ICTrek 不可达时走阿里云百炼 OpenAI 兼容接口（支持 Function Calling 工具调用）。"""
    if not config.DASHSCOPE_API_KEY:
        raise UpstreamError("AI 服务还没配置完成", status=503)

    with_tools = tool_runner is not None
    chat_msgs: list[dict[str, Any]] = [{"role": "system", "content": _system_prompt(with_tools, lang)}, *messages]
    total_in = 0
    total_out = 0

    for _ in range(MAX_TOOL_ROUNDS + 1):
        payload: dict[str, Any] = {
            "model": config.DASHSCOPE_TEXT_MODEL,
            "messages": chat_msgs,
            "max_tokens": 1_500,
        }
        if with_tools:
            payload["tools"] = butler_tools.chat_tools()
        try:
            response = await http.post(
                f"{config.DASHSCOPE_BASE_URL}/compatible-mode/v1/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {config.DASHSCOPE_API_KEY}"},
            )
        except httpx.HTTPError as exc:
            raise UpstreamError("AI 服务暂时连不上，请重试") from exc
        if response.status_code in (401, 403):
            raise UpstreamError("AI 服务配置有误，请联系管理员", status=503)
        if response.status_code == 429:
            raise UpstreamError("AI 服务忙，请稍后重试", status=429)
        if response.is_error:
            raise UpstreamError("AI 服务暂时不可用，请稍后再试")
        try:
            data = response.json()
            msg = data["choices"][0]["message"]
        except (ValueError, TypeError, KeyError, IndexError) as exc:
            raise UpstreamError("AI 返回的内容无法读取，请重试") from exc

        usage = data.get("usage") or {}
        total_in += int(usage.get("prompt_tokens") or 0)
        total_out += int(usage.get("completion_tokens") or 0)

        tool_calls = msg.get("tool_calls") or []
        if tool_calls and tool_runner is not None:
            chat_msgs.append(msg)
            for tc in tool_calls:
                fn = tc.get("function") or {}
                name = str(fn.get("name") or "")
                tc_id = str(tc.get("id") or "")
                result_str = tool_runner(name, _parse_args(fn.get("arguments")))
                chat_msgs.append({"role": "tool", "tool_call_id": tc_id, "content": result_str})
            continue

        text = str(msg.get("content") or "").strip()
        if not text:
            raise UpstreamError("AI 没有返回内容，请重试")
        return {
            "content": text,
            "model": str(data.get("model") or config.DASHSCOPE_TEXT_MODEL),
            "usage": {"input_tokens": total_in, "output_tokens": total_out},
            "elapsed_ms": int((time.monotonic() - started) * 1_000),
        }

    raise UpstreamError("AI 工具调用轮次超限，请重试")


TOOL_LABELS: dict[str, str] = {
    "create_family_plan": "创建家庭规划",
    "list_family_plans": "查询家庭规划",
    "create_repair_ticket": "提交报事报修工单",
    "list_my_tickets": "查询报事报修进度",
    "add_ledger_entry": "记录生活账目",
    "get_ledger_summary": "汇总本月生活记账",
    "list_unpaid_bills": "查询待缴生活账单",
    "get_today_medications": "查询今日用药提醒",
    "mark_medication_taken": "打卡今日服药记录",
    "create_complaint": "提交投诉建议",
}


async def _stream_ictrek(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    started: float,
    tool_runner: ToolRunner | None,
    *,
    lang: str = "zh",
    mode: str = "think",
):
    input_items: list[dict[str, Any]] = [
        {"role": m["role"], "content": [{"type": "input_text", "text": m["content"]}]} for m in messages
    ]
    total_in = 0
    total_out = 0
    with_tools = tool_runner is not None
    all_content: list[str] = []
    all_reasoning: list[str] = []

    for _ in range(MAX_TOOL_ROUNDS + 1):
        body = request_body(input_items, with_tools=with_tools, lang=lang)
        body["stream"] = True
        if mode == "think":
            body["reasoning"] = {"effort": "medium", "summary": "auto"}
        completed_data: dict[str, Any] | None = None
        round_text: list[str] = []

        async with http.stream(
            "POST",
            f"{config.ICTREK_BASE_URL}/responses",
            json=body,
            headers={"Authorization": f"Bearer {config.ICTREK_API_KEY}"},
            timeout=httpx.Timeout(90, connect=ICTREK_CONNECT_TIMEOUT),
        ) as resp:
            if resp.status_code in (401, 403):
                raise UpstreamError("AI 服务配置有误，请联系管理员", status=503)
            if resp.status_code == 429:
                raise UpstreamError("AI 服务忙，请稍后重试", status=429)
            if resp.is_error:
                raise UpstreamError("AI 服务暂时不可用，请稍后再试")

            async for raw_line in resp.aiter_lines():
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                payload_str = line[5:].strip()
                if not payload_str or payload_str == "[DONE]":
                    continue
                try:
                    evt = json.loads(payload_str)
                except ValueError:
                    continue
                etype = str(evt.get("type") or "")
                if etype in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
                    delta = str(evt.get("delta") or "")
                    if delta:
                        all_reasoning.append(delta)
                        yield {"type": "reasoning_delta", "text": delta}
                elif etype == "response.output_text.delta":
                    delta = str(evt.get("delta") or "")
                    if delta:
                        round_text.append(delta)
                        all_content.append(delta)
                        yield {"type": "content_delta", "text": delta}
                elif etype == "response.completed":
                    completed_data = evt.get("response") or evt

        data = completed_data or {}
        usage = data.get("usage") or {}
        total_in += int(usage.get("input_tokens") or 0)
        total_out += int(usage.get("output_tokens") or 0)

        outputs = data.get("output") or []
        calls = [item for item in outputs if item.get("type") == "function_call"]
        if calls and tool_runner is not None:
            for item in outputs:
                input_items.append(item)
            for call in calls:
                name = str(call.get("name") or "")
                call_id = str(call.get("call_id") or call.get("id") or "")
                label = TOOL_LABELS.get(name, name)
                yield {"type": "tool_start", "name": name, "label": f"正在{label}…"}
                result_str = tool_runner(name, _parse_args(call.get("arguments")))
                yield {"type": "tool_done", "name": name, "label": f"已完成{label}"}
                input_items.append({"type": "function_call_output", "call_id": call_id, "output": result_str})
            continue

        final_text = "".join(all_content).strip() or output_text(data)
        if not final_text:
            raise UpstreamError("AI 没有返回内容，请重试")
        if not round_text and final_text:
            yield {"type": "content_delta", "text": final_text}
        yield {
            "type": "result",
            "content": final_text,
            "reasoning": "".join(all_reasoning).strip(),
            "model": config.ICTREK_MODEL,
            "usage": {"input_tokens": total_in, "output_tokens": total_out},
            "elapsed_ms": int((time.monotonic() - started) * 1_000),
        }
        return

    raise UpstreamError("AI 工具调用轮次超限，请重试")


async def _stream_dashscope(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    started: float,
    tool_runner: ToolRunner | None,
    *,
    lang: str = "zh",
    mode: str = "think",
):
    if not config.DASHSCOPE_API_KEY:
        raise UpstreamError("AI 服务还没配置完成", status=503)

    with_tools = tool_runner is not None
    chat_msgs: list[dict[str, Any]] = [{"role": "system", "content": _system_prompt(with_tools, lang)}, *messages]
    total_in = 0
    total_out = 0
    all_content: list[str] = []
    all_reasoning: list[str] = []
    try_thinking = mode == "think"

    for _ in range(MAX_TOOL_ROUNDS + 1):
        round_content: list[str] = []
        tool_acc: dict[int, dict[str, str]] = {}
        model_name = config.DASHSCOPE_TEXT_MODEL

        for attempt in range(2):
            payload: dict[str, Any] = {
                "model": config.DASHSCOPE_TEXT_MODEL,
                "messages": chat_msgs,
                "max_tokens": 1_500,
                "stream": True,
                "stream_options": {"include_usage": True},
            }
            if with_tools:
                payload["tools"] = butler_tools.chat_tools()
            if try_thinking:
                payload["enable_thinking"] = True

            async with http.stream(
                "POST",
                f"{config.DASHSCOPE_BASE_URL}/compatible-mode/v1/chat/completions",
                json=payload,
                headers={"Authorization": f"Bearer {config.DASHSCOPE_API_KEY}"},
            ) as resp:
                if resp.status_code == 400 and try_thinking and attempt == 0:
                    try_thinking = False
                    continue
                if resp.status_code in (401, 403):
                    raise UpstreamError("AI 服务配置有误，请联系管理员", status=503)
                if resp.status_code == 429:
                    raise UpstreamError("AI 服务忙，请稍后重试", status=429)
                if resp.is_error:
                    raise UpstreamError("AI 服务暂时不可用，请稍后再试")

                async for raw_line in resp.aiter_lines():
                    line = raw_line.strip()
                    if not line.startswith("data:"):
                        continue
                    payload_str = line[5:].strip()
                    if not payload_str or payload_str == "[DONE]":
                        continue
                    try:
                        chunk = json.loads(payload_str)
                    except ValueError:
                        continue
                    if chunk.get("model"):
                        model_name = str(chunk["model"])
                    usage = chunk.get("usage")
                    if isinstance(usage, dict):
                        total_in += int(usage.get("prompt_tokens") or 0)
                        total_out += int(usage.get("completion_tokens") or 0)
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    r_delta = delta.get("reasoning_content")
                    if r_delta:
                        r_text = str(r_delta)
                        all_reasoning.append(r_text)
                        yield {"type": "reasoning_delta", "text": r_text}
                    c_delta = delta.get("content")
                    if c_delta:
                        c_text = str(c_delta)
                        round_content.append(c_text)
                        all_content.append(c_text)
                        yield {"type": "content_delta", "text": c_text}
                    for tc in delta.get("tool_calls") or []:
                        idx = int(tc.get("index") or 0)
                        cur = tool_acc.setdefault(idx, {"id": "", "name": "", "arguments": ""})
                        if tc.get("id"):
                            cur["id"] = str(tc["id"])
                        fn = tc.get("function") or {}
                        if fn.get("name"):
                            cur["name"] += str(fn["name"])
                        if fn.get("arguments"):
                            cur["arguments"] += str(fn["arguments"])
            break

        if tool_acc and tool_runner is not None:
            ordered = [tool_acc[k] for k in sorted(tool_acc.keys())]
            chat_msgs.append(
                {
                    "role": "assistant",
                    "content": "".join(round_content) or None,
                    "tool_calls": [
                        {
                            "id": tc["id"] or f"call_{i}",
                            "type": "function",
                            "function": {"name": tc["name"], "arguments": tc["arguments"] or "{}"},
                        }
                        for i, tc in enumerate(ordered)
                    ],
                }
            )
            for i, tc in enumerate(ordered):
                name = tc["name"]
                tc_id = tc["id"] or f"call_{i}"
                label = TOOL_LABELS.get(name, name)
                yield {"type": "tool_start", "name": name, "label": f"正在{label}…"}
                result_str = tool_runner(name, _parse_args(tc["arguments"]))
                yield {"type": "tool_done", "name": name, "label": f"已完成{label}"}
                chat_msgs.append({"role": "tool", "tool_call_id": tc_id, "content": result_str})
            continue

        final_text = "".join(all_content).strip()
        if not final_text:
            raise UpstreamError("AI 没有返回内容，请重试")
        yield {
            "type": "result",
            "content": final_text,
            "reasoning": "".join(all_reasoning).strip(),
            "model": model_name,
            "usage": {"input_tokens": total_in, "output_tokens": total_out},
            "elapsed_ms": int((time.monotonic() - started) * 1_000),
        }
        return

    raise UpstreamError("AI 工具调用轮次超限，请重试")


async def complete_stream(
    http: httpx.AsyncClient,
    messages: list[dict[str, str]],
    *,
    tool_runner: ToolRunner | None = None,
    lang: str = "zh",
    mode: str = "think",
):
    """流式返回真实 LLM 思考过程（reasoning_delta）、工具调用进度与正文 token。"""
    started = time.monotonic()
    if not config.ICTREK_API_KEY:
        async for evt in _stream_dashscope(http, messages, started, tool_runner, lang=lang, mode=mode):
            yield evt
        return
    emitted_any = False
    try:
        async for evt in _stream_ictrek(http, messages, started, tool_runner, lang=lang, mode=mode):
            emitted_any = True
            yield evt
    except (httpx.HTTPError, UpstreamError) as exc:
        if emitted_any:
            raise
        log.warning("ICTrek stream failed (%s), falling back to DashScope stream", exc)
        async for evt in _stream_dashscope(http, messages, started, tool_runner, lang=lang, mode=mode):
            yield evt
