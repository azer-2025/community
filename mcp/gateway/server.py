"""MCP 网关。

智能体运行时只连网关，网关按工具名转发到各业务 MCP（Streamable HTTP，D-012）。
- A1-25：进程与健康检查 /health。
- A1-21：最简转发。下游服务先从环境变量 GATEWAY_SERVICES 读（「名字=地址」，逗号分隔），
  换成从中台 McpService 注册表读在 A2-15。
- A2-13：智能体令牌鉴权。/mcp 的每个 HTTP 请求都要带 `Authorization: Bearer <智能体令牌>`，网关调中台内部接口校验
  （令牌存在、没有停用），不通过返回 401；通过后只列出、只转发令牌可调用的服务里的工具。
- A2-11、A2-14：每次调用工具写一条审计日志，鉴权被拒也写（来源地址和原因）。审计经中台内部接口写，
  参数里的手机号、身份证号由中台脱敏后入库（A2-12）。
身份注入、限流在 A2-17～A2-21。

调中台用 `hys.backend.client()`，自动带服务令牌（D-110），所以网关要和中台配同一个 SERVICE_TOKEN。

启动：cd mcp && python -m gateway.server    → http://127.0.0.1:8200/mcp ，健康检查 /health
"""

import os
import uuid
from dataclasses import dataclass
from time import perf_counter
from typing import Any

import uvicorn
from mcp import Client
from mcp.server.context import ServerRequestContext
from mcp.server.lowlevel import Server
from mcp.server.mcpserver import MCPServer
from mcp.types import CallToolRequestParams, CallToolResult, ListToolsResult, PaginatedRequestParams, TextContent, Tool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from hys import backend
from hys.identity import META_KEY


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


@dataclass(frozen=True)
class Agent:
    """鉴权通过的智能体：名字（审计里记它）和可调用的服务名。"""

    name: str
    scopes: frozenset[str]


@dataclass(frozen=True)
class Found:
    tool: Tool
    service: str
    target: str | MCPServer


def new_trace_id() -> str:
    """调用方没给调用链编号时网关自己生成，16 位十六进制。"""
    return uuid.uuid4().hex[:16]


def risk_of(tool: Tool) -> str:
    """和中台注册表同一个规则（backend/app/services/mcp_registry.py）：meta 里写了 risk 就用它，否则只读算读，其余算写。"""
    risk = (tool.meta or {}).get("risk")
    if risk in ("read", "write", "trade"):
        return risk
    return "read" if tool.annotations and tool.annotations.read_only_hint else "write"


async def authenticate(token: str) -> dict[str, Any]:
    async with backend.client() as http:
        r = await http.post("/api/internal/platform/agent-auth", json={"token": token})
    r.raise_for_status()
    return r.json()


async def write_audit(**fields: Any) -> None:
    async with backend.client() as http:
        r = await http.post("/api/internal/platform/audit", json=fields)
    r.raise_for_status()


def bearer_token(scope: Scope) -> str:
    for key, value in scope.get("headers", []):
        if key == b"authorization":
            scheme, _, token = value.decode("latin-1").partition(" ")
            return token.strip() if scheme.lower() == "bearer" else ""
    return ""


def source_of(scope: Scope) -> str:
    """调用方 IP（端口每次连接都变，查来源用不上，不记）。"""
    client = scope.get("client")
    return client[0] if client else ""


class AgentAuth:
    """/mcp 的每个请求先校验智能体令牌（A2-13）；不通过返回 401 并记审计（A2-14），通过的把智能体放进 request.state。"""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/mcp"):
            await self.app(scope, receive, send)
            return
        result = await authenticate(bearer_token(scope))
        if not result["ok"]:
            await write_audit(
                trace_id=new_trace_id(),
                agent=result["agent"],
                ok=False,
                error=result["reason"],
                source=source_of(scope),
            )
            body = {"ok": False, "error": {"code": "unauthorized", "message": result["reason"]}}
            await JSONResponse(body, status_code=401)(scope, receive, send)
            return
        scope.setdefault("state", {})["agent"] = Agent(result["agent"], frozenset(result["scopes"]))
        await self.app(scope, receive, send)


def caller(ctx: ServerRequestContext) -> tuple[Agent, str]:
    """当前请求的智能体和来源地址。不经 HTTP（进程内直连）的调用没有令牌，一律拒绝。"""
    request: Request | None = ctx.request
    agent = getattr(request.state, "agent", None) if request is not None else None
    if agent is None:
        raise PermissionError("网关只接受带智能体令牌的 HTTP 调用")
    return agent, source_of(request.scope)


async def collect_tools() -> dict[str, Found]:
    """连每个下游服务列工具 → {工具名: 工具和所在服务}。工具名在全部服务里必须唯一（docs/mcp-tools/）。"""
    tools: dict[str, Found] = {}
    for service, target in SERVICES.items():
        async with Client(target) as client:
            for tool in (await client.list_tools()).tools:
                if tool.name in tools:
                    raise RuntimeError(f"工具名重复：{tool.name}（服务 {service}）")
                tools[tool.name] = Found(tool, service, target)
    return tools


async def list_tools(ctx: ServerRequestContext, params: PaginatedRequestParams | None) -> ListToolsResult:
    agent, _ = caller(ctx)
    return ListToolsResult(tools=[f.tool for f in (await collect_tools()).values() if f.service in agent.scopes])


def outcome(result: CallToolResult) -> tuple[bool, str]:
    """调用结果 → (是否成功, 错误)。工具抛异常、业务失败（ok=false）都算失败。"""
    if result.is_error:
        return False, " ".join(c.text for c in result.content if isinstance(c, TextContent))
    body = result.structured_content
    if isinstance(body, dict) and body.get("ok") is False:
        err = body.get("error") or {}
        return False, f"{err.get('code', '')}：{err.get('message', '')}"
    return True, ""


def refuse(text: str) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=text)], is_error=True)


async def call_tool(ctx: ServerRequestContext, params: CallToolRequestParams) -> CallToolResult:
    agent, source = caller(ctx)
    # 居民和调用链编号先按调用方放在 _meta 里的身份记（格式同 hys.identity.Identity）；网关怎么注入身份在 A2-17～A2-19 定
    identity = (ctx.meta or {}).get(META_KEY) or {}
    arguments = params.arguments or {}
    log = {
        "trace_id": str(identity.get("trace_id") or new_trace_id())[:32],
        "agent": agent.name,
        "resident_id": identity.get("user_id"),
        "tool": params.name,
        "params": arguments,
        "source": source,
    }
    found = (await collect_tools()).get(params.name)
    if found is None:
        await write_audit(**log, ok=False, error="没有这个工具")
        return refuse(f"没有这个工具：{params.name}")
    log |= {"service": found.service, "risk": risk_of(found.tool)}
    if found.service not in agent.scopes:
        await write_audit(**log, ok=False, error=f"令牌无权调用服务 {found.service}")
        return refuse(f"智能体 {agent.name} 无权调用 {params.name}（服务 {found.service} 不在令牌范围内）")
    started = perf_counter()
    try:
        async with Client(found.target) as client:
            result = await client.call_tool(params.name, arguments)
    except Exception as e:
        # 下游连不上、协议出错：记下失败再原样抛出，不吞
        await write_audit(**log, duration_ms=round((perf_counter() - started) * 1000), ok=False, error=repr(e))
        raise
    ok, error = outcome(result)
    await write_audit(**log, duration_ms=round((perf_counter() - started) * 1000), ok=ok, error=error)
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
    app = server.streamable_http_app(host=host, custom_starlette_routes=[Route("/health", health, methods=["GET"])])
    app.add_middleware(AgentAuth)
    return app


if __name__ == "__main__":
    host = os.environ.get("MCP_HOST", "127.0.0.1")
    uvicorn.run(create_app(host), host=host, port=int(os.environ.get("GATEWAY_PORT", "8200")))
