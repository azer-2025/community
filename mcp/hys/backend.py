"""业务 MCP 调中台接口用的 HTTP 客户端（业务 MCP 只调 backend 的接口，不直接连数据库，CLAUDE.md 第 4 节）。

    async with backend.client() as http:
        r = await http.get("/api/...")

地址读环境变量 `BACKEND_URL`。契约测试把 `transport` 换成进程内的中台（`mcp/conftest.py` 的 `backend` 夹具），
请求不出进程，连的是测试库。服务间令牌（A2-06、A2-07）做好后在这里统一带上。
"""

import os

import httpx

BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8100")
TIMEOUT = 10.0

# 契约测试换成 httpx.ASGITransport(中台 app)；正式运行为 None，走真实网络
transport: httpx.AsyncBaseTransport | None = None


def client() -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=BACKEND_URL, transport=transport, timeout=TIMEOUT)
