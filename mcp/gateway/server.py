"""MCP 网关（A1-25 骨架）。

智能体运行时只连网关，网关再按工具名转发到各业务 MCP。现在只有进程和健康检查；
服务注册表、工具转发、令牌鉴权、身份注入、审计、限流在 W2 补（A2-11～A2-21）。

启动：cd mcp && python -m gateway.server    → http://127.0.0.1:8200/mcp（Streamable HTTP），健康检查 /health
"""

import os

from mcp.server.mcpserver import MCPServer
from starlette.requests import Request
from starlette.responses import JSONResponse

server = MCPServer("hys-gateway", instructions="汉阳澍数字社区 MCP 网关：智能体调用业务工具的统一入口。")


@server.custom_route("/health", methods=["GET"])
async def health(request: Request) -> JSONResponse:
    return JSONResponse({"ok": True, "data": {"service": "hys-gateway"}})


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("GATEWAY_PORT", "8200")),
    )
