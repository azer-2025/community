"""MCP 网关。

智能体运行时只连网关，网关按工具名转发到各业务 MCP（Streamable HTTP，D-012）。
- A1-25：进程与健康检查 /health。
- A1-21：最简转发。下游服务先从环境变量 GATEWAY_SERVICES 读（「名字=地址」，逗号分隔），
  W2 换成从中台 McpService 注册表读（A2-15）；令牌鉴权、身份注入、审计、限流也在 W2 补（A2-11～A2-21）。

启动：cd mcp && python -m gateway.server    → http://127.0.0.1:8200/mcp ，健康检查 /health
"""

import os
from typing import Any

import uvicorn
from mcp import Client
from mcp.server.lowlevel import Server
from mcp.server.mcpserver import MCPServer
from mcp.types import CallToolRequestParams, CallToolResult, ListToolsResult, PaginatedRequestParams, TextContent, Tool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route


def parse_services(raw: str) -> dict[str, str]:
    """「hello=http://127.0.0.1:8201/mcp,hys-ticket=http://...」→ {名字: 地址}。"""
    services = {}
    for item in filter(None, (part.strip() for part in raw.split(","))):
        name, sep, url = item.partition("=")
        if not sep or not name.strip() or not url.strip():
            raise ValueError(f"GATEWAY_SERVICES 格式应为「名字=地址」，逗号分隔：{item!r}")
        services[name.strip()] = url.strip()
    return services


# 下游服务：值是地址；测试里可以换成服务对象（mcp.Client 支持进程内连接）
SERVICES: dict[str, str | MCPServer] = parse_services(
    os.environ.get("GATEWAY_SERVICES", "hello=http://127.0.0.1:8201/mcp")
)


async def collect_tools() -> dict[str, tuple[Tool, str | MCPServer]]:
    """连每个下游服务列工具 → {工具名: (工具定义, 所在服务)}。工具名在全部服务里必须唯一（docs/mcp-tools.md）。"""
    tools: dict[str, tuple[Tool, str | MCPServer]] = {}
    for service, target in SERVICES.items():
        async with Client(target) as client:
            for tool in (await client.list_tools()).tools:
                if tool.name in tools:
                    raise RuntimeError(f"工具名重复：{tool.name}（服务 {service}）")
                tools[tool.name] = (tool, target)
    return tools


async def list_tools(ctx: Any, params: PaginatedRequestParams | None) -> ListToolsResult:
    return ListToolsResult(tools=[tool for tool, _ in (await collect_tools()).values()])


async def call_tool(ctx: Any, params: CallToolRequestParams) -> CallToolResult:
    found = (await collect_tools()).get(params.name)
    if found is None:
        return CallToolResult(content=[TextContent(type="text", text=f"没有这个工具：{params.name}")], is_error=True)
    async with Client(found[1]) as client:
        result = await client.call_tool(params.name, params.arguments or {})
    return CallToolResult(
        content=result.content, structured_content=result.structured_content, is_error=result.is_error
    )


async def health(request: Request) -> JSONResponse:
    return JSONResponse({"ok": True, "data": {"service": "hys-gateway", "services": sorted(SERVICES)}})


server = Server(
    "hys-gateway",
    instructions="汉阳澍数字社区 MCP 网关：智能体调用业务工具的统一入口。",
    on_list_tools=list_tools,
    on_call_tool=call_tool,
)


def create_app(host: str = "127.0.0.1"):
    return server.streamable_http_app(host=host, custom_starlette_routes=[Route("/health", health, methods=["GET"])])


if __name__ == "__main__":
    host = os.environ.get("MCP_HOST", "127.0.0.1")
    uvicorn.run(create_app(host), host=host, port=int(os.environ.get("GATEWAY_PORT", "8200")))
