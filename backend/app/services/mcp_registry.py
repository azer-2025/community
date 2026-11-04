"""MCP 注册表：连服务读工具清单、试调只读工具（审计与计量 · MCP 服务，A）。

工具的说明、参数、风险以服务自己报的为准（list_tools），注册表只存一份快照，「刷新工具」时重读。
风险：工具 meta 里写了 risk（read / write / trade）就用它；否则看 MCP 标准注解 readOnlyHint，
只读算「读」，其余一律算「写」。

第三方服务的密钥不进数据库（CLAUDE.md 第 8 节）：地址和请求头里写 `${环境变量名}`，
连接时才从环境变量换成真值；没配的变量直接报错，不带空值去连。
"""

import os
import re
from typing import Any

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.types import Tool

TIMEOUT = 10.0
RISKS = ("read", "write", "trade")


class McpError(Exception):
    """连不上服务、服务报错，message 直接给管理员看。"""


def _type(schema: dict[str, Any]) -> str:
    t = schema.get("type")
    if isinstance(t, list):
        t = next((x for x in t if x != "null"), "string")
    if t == "array":
        return f"{_type(schema.get('items', {}))}[]"
    if "enum" in schema:
        return " / ".join(str(v) for v in schema["enum"])
    if not t and "anyOf" in schema:
        return _type(next((s for s in schema["anyOf"] if s.get("type") != "null"), {}))
    return t or "any"


def tool_spec(tool: Tool) -> dict[str, Any]:
    schema = tool.input_schema or {}
    required = set(schema.get("required", []))
    params = [
        {
            "name": name,
            "type": _type(prop),
            "required": name in required,
            "description": prop.get("description", ""),
        }
        for name, prop in (schema.get("properties") or {}).items()
    ]
    risk = (tool.meta or {}).get("risk")
    if risk not in RISKS:
        risk = "read" if tool.annotations and tool.annotations.read_only_hint else "write"
    return {
        "name": tool.name,
        "title": tool.title or (tool.annotations.title if tool.annotations else None) or "",
        "description": (tool.description or "").strip(),
        "risk": risk,
        "params": params,
    }


VAR = re.compile(r"\$\{([A-Z][A-Z0-9_]*)\}")


def env_vars(url: str, headers: dict[str, str]) -> list[str]:
    """地址和请求头里引用了哪些环境变量。"""
    return sorted({m for text in (url, *headers.values()) for m in VAR.findall(text)})


def _resolve(url: str, headers: dict[str, str]) -> tuple[str, dict[str, str]]:
    missing = [name for name in env_vars(url, headers) if not os.getenv(name)]
    if missing:
        raise McpError(f"环境变量没有配置：{'、'.join(missing)}")

    def sub(text: str) -> str:
        return VAR.sub(lambda m: os.environ[m.group(1)], text)

    return sub(url), {k: sub(v) for k, v in headers.items()}


async def probe(url: str, headers: dict[str, str]) -> dict[str, Any]:
    """连服务握手并列工具：返回服务自报的名字、说明和工具明细。"""
    real_url, real_headers = _resolve(url, headers)
    try:
        async with (
            httpx2.AsyncClient(headers=real_headers, timeout=TIMEOUT) as http,
            Client(streamable_http_client(real_url, http_client=http)) as client,
        ):
            tools = (await client.list_tools()).tools
            info = client.server_info
            return {
                "server_name": info.name if info else "",
                "instructions": (client.instructions or "").strip(),
                "tools": [tool_spec(t) for t in tools],
            }
    except Exception as e:  # noqa: BLE001 —— 网络、协议、鉴权失败都要变成一句给管理员看的话
        raise McpError(f"连不上 {url}：{_reason(e, url, headers)}") from e


async def call(url: str, headers: dict[str, str], tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
    real_url, real_headers = _resolve(url, headers)
    try:
        async with (
            httpx2.AsyncClient(headers=real_headers, timeout=TIMEOUT) as http,
            Client(streamable_http_client(real_url, http_client=http)) as client,
        ):
            result = await client.call_tool(tool, arguments)
    except Exception as e:  # noqa: BLE001
        raise McpError(f"调用失败：{_reason(e, url, headers)}") from e
    texts = [c.text for c in result.content if getattr(c, "type", "") == "text"]
    return {"is_error": bool(result.is_error), "structured": result.structured_content, "text": "\n".join(texts)}


def _reason(e: BaseException, url: str, headers: dict[str, str]) -> str:
    """给管理员看的出错原因。异常文字里可能带着换好真值的地址，把密钥换回 ${变量名}。"""
    # anyio 的 TaskGroup 会把真正的异常包在 ExceptionGroup 里
    while isinstance(e, BaseExceptionGroup) and e.exceptions:
        e = e.exceptions[0]
    text = str(e) or type(e).__name__
    for name in env_vars(url, headers):
        text = text.replace(os.environ[name], f"${{{name}}}")
    return text
