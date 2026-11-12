"""MCP 网关：智能体调用业务工具的统一入口（D-012、D-111、D-112）。

智能体运行时只连网关，网关按工具名转发到各业务 MCP（Streamable HTTP）。每个工具调用依次经过：

1. 令牌鉴权（A2-13）：/mcp 的每个 HTTP 请求都要带 `Authorization: Bearer <智能体令牌>`；居民在对话时再带
   `X-Resident-Token: <居民会话令牌>`；商户端和 AI 店长对话时带 `X-Merchant-Token: <商户令牌>`（D-216）。
   网关调中台内部接口校验，不通过返回 401 并记审计（A2-14）。
2. 服务注册表（A2-15）：服务地址和可转发的工具从中台 McpService 读，只有后台启用、登记过的工具才转发。
3. 限流（A2-20）：每个智能体每分钟最多 GATEWAY_RATE_LIMIT 次工具调用，超了返回 rate_limited。
4. 幂等（A2-21）：写、交易类工具必须带 idempotency_key；同一个键再调直接返回第一次的结果，不再执行。
5. 身份注入（A2-17～A2-19）：居民和房屋只取自居民会话令牌，商户账号只取自商户令牌，智能体取自智能体令牌，
   连同调用链编号放进转发请求的
   `_meta["hys/identity"]`，工具用 `hys.identity.current_identity(ctx)` 读。参数里的 user_id 等身份字段一律丢弃，
   调用方自己放的 `_meta["hys/identity"]` 也不认——身份只信网关。
6. 转发（A2-16）并写审计（A2-11）：参数里的手机号、身份证号由中台入库前脱敏（A2-12）。

调中台用 `hys.backend.client()`，自动带服务令牌（D-110），所以网关要和中台配同一个 SERVICE_TOKEN。

启动：cd mcp && python -m gateway.server    → http://127.0.0.1:8200/mcp ，健康检查 /health
"""

import json
import os
import re
import uuid
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from time import monotonic, perf_counter
from typing import Any

import httpx2
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.server.context import ServerRequestContext
from mcp.server.lowlevel import Server
from mcp.types import CallToolRequestParams, CallToolResult, ListToolsResult, PaginatedRequestParams, TextContent, Tool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from hys import backend
from hys.identity import Identity
from hys.result import error

# 智能体运行时把一句话的调用链编号放在 _meta 的这个键下（backend/app/agent/runtime.py 的 TRACE_KEY）
TRACE_KEY = "hys/trace_id"
# 身份字段：模型在参数里传的一律丢弃，工具只从网关注入的上下文取（A2-19，CLAUDE.md 第 4 节）
RESERVED_PARAMS = frozenset(
    {"user_id", "resident_id", "household_id", "agent", "trace_id", "merchant_user_id", "merchant_id"}
)
WRITE_RISKS = ("write", "trade")
RATE_LIMIT = int(os.environ.get("GATEWAY_RATE_LIMIT", "60"))  # 每个智能体每分钟最多调几次工具（A2-20）
DOWNSTREAM_TIMEOUT = httpx2.Timeout(30, read=120)
DOWNSTREAM_SSL = httpx2.create_ssl_context()  # 每次转发都新建客户端，共用一份证书，免得每次重新加载


@dataclass(frozen=True)
class Caller:
    """鉴权通过的调用方：智能体（审计里记它）、可调用的服务、居民身份（没带居民令牌时为空）、来源 IP。"""

    agent: str
    scopes: frozenset[str]
    user_id: int | None = None
    household_id: int | None = None
    merchant_user_id: int | None = None  # 带了商户令牌时的商户账号（D-216）
    source: str = ""


@dataclass(frozen=True)
class Service:
    """注册表里的一个启用的服务。tools 是后台登记过的工具 → 风险（read / write / trade）。"""

    name: str
    url: str
    headers: dict[str, str]
    tools: dict[str, str]


def new_trace_id() -> str:
    """调用方没给调用链编号时网关自己生成，16 位十六进制。"""
    return uuid.uuid4().hex[:16]


# ---- 调中台内部接口 ----


async def authenticate(token: str, resident_token: str, merchant_token: str = "") -> dict[str, Any]:
    async with backend.client() as http:
        r = await http.post(
            "/api/internal/platform/agent-auth",
            json={"token": token, "resident_token": resident_token, "merchant_token": merchant_token},
        )
    r.raise_for_status()
    return r.json()


async def write_audit(**fields: Any) -> None:
    async with backend.client() as http:
        r = await http.post("/api/internal/platform/audit", json=fields)
    r.raise_for_status()


async def load_registry() -> dict[str, Service]:
    """A2-15：从中台读启用的服务。每次调用都读，后台停用服务、刷新工具立即生效。"""
    async with backend.client() as http:
        r = await http.get("/api/internal/platform/services")
    r.raise_for_status()
    return {
        s["name"]: Service(s["name"], s["url"], s["headers"], {t["name"]: t["risk"] for t in s["tools"]})
        for s in r.json()
    }


async def idempotency(action: str, **body: Any) -> dict[str, Any]:
    async with backend.client() as http:
        r = await http.post(f"/api/internal/platform/idempotency/{action}", json=body)
    r.raise_for_status()
    return r.json()


# ---- 连业务 MCP ----

VAR = re.compile(r"\$\{([A-Z][A-Z0-9_]*)\}")


def resolve(text: str) -> str:
    """注册表里的地址和请求头写的是 ${环境变量名}，连接时才换成真值（同 backend/app/services/mcp_registry.py）。"""
    missing = sorted({name for name in VAR.findall(text) if not os.getenv(name)})
    if missing:
        raise RuntimeError(f"网关的环境变量没有配置：{'、'.join(missing)}")
    return VAR.sub(lambda m: os.environ[m.group(1)], text)


@asynccontextmanager
async def connect(service: Service) -> AsyncIterator[Client]:
    headers = {k: resolve(v) for k, v in service.headers.items()}
    async with (
        httpx2.AsyncClient(headers=headers, timeout=DOWNSTREAM_TIMEOUT, verify=DOWNSTREAM_SSL) as http,
        Client(streamable_http_client(resolve(service.url), http_client=http)) as client,
    ):
        yield client


# ---- 鉴权 ----


def header(scope: Scope, name: bytes) -> str:
    for key, value in scope.get("headers", []):
        if key == name:
            return value.decode("latin-1").strip()
    return ""


def bearer_token(scope: Scope) -> str:
    scheme, _, token = header(scope, b"authorization").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


def source_of(scope: Scope) -> str:
    """调用方 IP（端口每次连接都变，查来源用不上，不记）。"""
    client = scope.get("client")
    return client[0] if client else ""


class AgentAuth:
    """/mcp 的每个请求先校验智能体令牌和居民令牌（A2-13、A2-17）；不通过返回 401 并记审计（A2-14），
    通过的把调用方放进 request.state。"""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/mcp"):
            await self.app(scope, receive, send)
            return
        result = await authenticate(
            bearer_token(scope), header(scope, b"x-resident-token"), header(scope, b"x-merchant-token")
        )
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
        scope.setdefault("state", {})["caller"] = Caller(
            agent=result["agent"],
            scopes=frozenset(result["scopes"]),
            user_id=result["user_id"],
            household_id=result["household_id"],
            merchant_user_id=result.get("merchant_user_id"),
            source=source_of(scope),
        )
        await self.app(scope, receive, send)


def caller_of(ctx: ServerRequestContext) -> Caller:
    """当前请求的调用方。不经 HTTP（进程内直连）的调用没有令牌，一律拒绝。"""
    request: Request | None = ctx.request
    caller = getattr(request.state, "caller", None) if request is not None else None
    if caller is None:
        raise PermissionError("网关只接受带智能体令牌的 HTTP 调用")
    return caller


# ---- 限流（A2-20）----


@dataclass
class RateLimiter:
    """每个智能体滑动 60 秒窗口内最多 limit 次。计数在网关进程内存里：网关只跑一个进程，重启清零。"""

    limit: int
    window: float = 60.0
    hits: dict[str, deque[float]] = field(default_factory=dict)

    def allow(self, agent: str) -> bool:
        now = monotonic()
        recent = self.hits.setdefault(agent, deque())
        while recent and recent[0] <= now - self.window:
            recent.popleft()
        if len(recent) >= self.limit:
            return False
        recent.append(now)
        return True


limiter = RateLimiter(RATE_LIMIT)


# ---- MCP 处理函数 ----


def without_reserved(schema: dict[str, Any]) -> dict[str, Any]:
    """工具参数表去掉身份字段：模型看不到，也就不会去填（A2-19）。"""
    props = schema.get("properties") or {}
    if not RESERVED_PARAMS & props.keys():
        return schema
    return {
        **schema,
        "properties": {k: v for k, v in props.items() if k not in RESERVED_PARAMS},
        "required": [k for k in schema.get("required", []) if k not in RESERVED_PARAMS],
    }


async def list_tools(ctx: ServerRequestContext, params: PaginatedRequestParams | None) -> ListToolsResult:
    """令牌范围内、注册表里启用的服务，连上去列工具；只给出后台登记过的工具。"""
    caller = caller_of(ctx)
    tools: list[Tool] = []
    for service in (await load_registry()).values():
        if service.name not in caller.scopes:
            continue
        async with connect(service) as client:
            listed = (await client.list_tools()).tools
        tools += [
            t.model_copy(update={"input_schema": without_reserved(t.input_schema)})
            for t in listed
            if t.name in service.tools
        ]
    return ListToolsResult(tools=tools)


def outcome(result: CallToolResult) -> tuple[bool, str]:
    """调用结果 → (是否成功, 错误)。工具抛异常、业务失败（ok=false）都算失败。"""
    if result.is_error:
        return False, " ".join(c.text for c in result.content if isinstance(c, TextContent))
    body = result.structured_content
    if isinstance(body, dict) and body.get("ok") is False:
        err = body.get("error") or {}
        return False, f"{err.get('code', '')}：{err.get('message', '')}"
    return True, ""


def refuse(code: str, message: str) -> CallToolResult:
    """网关拒绝也按统一返回格式（CLAUDE.md 第 4 节），模型拿到的是一句能转告居民的话。"""
    body = error(code, message)
    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(body, ensure_ascii=False))], structured_content=body
    )


def find(registry: dict[str, Service], tool: str) -> Service | None:
    return next((s for s in registry.values() if tool in s.tools), None)


async def call_tool(ctx: ServerRequestContext, params: CallToolRequestParams) -> CallToolResult:
    caller = caller_of(ctx)
    trace_id = str((ctx.meta or {}).get(TRACE_KEY) or new_trace_id())[:32]
    arguments = params.arguments or {}
    log: dict[str, Any] = {
        "trace_id": trace_id,
        "agent": caller.agent,
        "resident_id": caller.user_id,
        "tool": params.name,
        "params": arguments,  # 原样记（含被丢弃的身份字段），查伪造身份时看得到
        "source": caller.source,
    }

    async def reject(reason: str, code: str, message: str) -> CallToolResult:
        await write_audit(**log, ok=False, error=reason)
        return refuse(code, message)

    if not limiter.allow(caller.agent):
        return await reject(
            f"超过限流：每分钟 {limiter.limit} 次", "rate_limited", "现在用的人比较多，请稍等一分钟再试"
        )
    service = find(await load_registry(), params.name)
    if service is None:
        return await reject("没有这个工具", "tool_not_found", f"没有这个工具：{params.name}")
    risk = service.tools[params.name]
    log |= {"service": service.name, "risk": risk}
    if service.name not in caller.scopes:
        return await reject(
            f"令牌无权调用服务 {service.name}",
            "forbidden",
            f"智能体 {caller.agent} 无权调用 {params.name}（服务 {service.name} 不在令牌范围内）",
        )
    forwarded = {k: v for k, v in arguments.items() if k not in RESERVED_PARAMS}
    key = None
    if risk in WRITE_RISKS:
        key = forwarded.get("idempotency_key")
        if not isinstance(key, str) or not 1 <= len(key) <= 64:
            return await reject(
                "写类工具没带幂等键", "idempotency_key_required", "写、交易类工具要带 idempotency_key（1～64 个字符）"
            )
        slot = {"agent": caller.agent, "resident_id": caller.user_id or 0, "tool": params.name, "key": key}
        claim = await idempotency("claim", **slot)
        if claim["state"] == "pending":
            return await reject("同一个幂等键正在调用", "in_progress", "刚才的操作还在处理，请稍后再看结果")
        if claim["state"] == "done":
            # 同一个键已经成功过：不再执行，原样返回第一次的结果
            await write_audit(**log, duration_ms=0, ok=True, error="幂等键重复，返回第一次的结果")
            return CallToolResult.model_validate(claim["result"])

    identity = Identity(
        agent=caller.agent,
        trace_id=trace_id,
        user_id=caller.user_id,
        household_id=caller.household_id,
        merchant_user_id=caller.merchant_user_id,
    )
    started = perf_counter()
    try:
        async with connect(service) as client:
            result = await client.call_tool(params.name, forwarded, meta=identity.to_meta())
    except Exception as e:
        # 下游连不上、协议出错：放开幂等键、记下失败，再原样抛出，不吞
        if key is not None:
            await idempotency("release", **slot)
        await write_audit(**log, duration_ms=round((perf_counter() - started) * 1000), ok=False, error=repr(e))
        raise
    ok, err = outcome(result)
    if key is not None:
        if ok:
            await idempotency("finish", **slot, result=result.model_dump(mode="json", by_alias=True, exclude_none=True))
        else:
            await idempotency("release", **slot)  # 失败的不存：改好参数后用同一个键还能再调
    await write_audit(**log, duration_ms=round((perf_counter() - started) * 1000), ok=ok, error=err)
    return CallToolResult(
        content=result.content, structured_content=result.structured_content, is_error=result.is_error
    )


async def health(request: Request) -> JSONResponse:
    return JSONResponse({"ok": True, "data": {"service": "hys-gateway", "rate_limit": limiter.limit}})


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
