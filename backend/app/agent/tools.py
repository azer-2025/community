"""连 MCP 网关；MCP 工具 ↔ 模型工具定义的转换。"""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.types import CallToolResult, Tool

from ..config import MCP_GATEWAY_TOKEN, MCP_GATEWAY_URL


@asynccontextmanager
async def connect_gateway(
    url: str = MCP_GATEWAY_URL, token: str = MCP_GATEWAY_TOKEN, resident_token: str = "", merchant_token: str = ""
) -> AsyncIterator[Client]:
    """用官方 SDK 客户端连网关（Streamable HTTP，D-012）。

    智能体令牌放 Authorization 头，网关据此鉴权、记审计（A2-13）；居民对话时带上居民会话令牌，
    网关从它解析居民和房屋、注入工具上下文（A2-17）。一次连接对应一位居民的一段对话。
    商户端和 AI 店长对话时带上商户令牌，网关解析出商户账号注入上下文（D-216）。
    """
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if resident_token:
        headers["X-Resident-Token"] = resident_token
    if merchant_token:
        headers["X-Merchant-Token"] = merchant_token
    async with (
        httpx2.AsyncClient(headers=headers, timeout=httpx2.Timeout(30, read=300)) as http,
        Client(streamable_http_client(url, http_client=http)) as client,
    ):
        yield client


def to_model_tool(tool: Tool) -> dict[str, Any]:
    """MCP 工具定义 → DeepSeek（OpenAI 格式）的 function 工具定义。"""
    return {
        "type": "function",
        "function": {"name": tool.name, "description": tool.description or "", "parameters": tool.input_schema},
    }


def result_text(result: CallToolResult) -> str:
    """工具结果 → 交回模型的文字：有结构化结果就用它的 JSON（统一的 ok/data、ok/error），否则拼文字内容。"""
    if result.structured_content is not None:
        return json.dumps(result.structured_content, ensure_ascii=False)
    text = "\n".join(c.text for c in result.content if c.type == "text")
    return f"工具调用出错：{text}" if result.is_error else text
