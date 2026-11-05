"""业务 MCP 调中台接口用的 HTTP 客户端（业务 MCP 只调 backend 的接口，不直接连数据库，CLAUDE.md 第 4 节）。

    async with backend.client() as http:
        r = await http.get("/api/internal/...")

地址读环境变量 `BACKEND_URL`。每个请求都带服务令牌 `SERVICE_TOKEN`（A2-06，D-110），中台的内部接口
`/api/internal/*` 只认它（A2-07）；值和中台 `.env` 里的 `SERVICE_TOKEN` 相同，本地开发两边都用默认值。
契约测试把 `transport` 换成进程内的中台（`mcp/conftest.py` 的 `backend` 夹具），请求不出进程，连的是测试库。
"""

import os

import httpx

BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8100")
SERVICE_TOKEN = os.getenv("SERVICE_TOKEN", "dev-service-token")  # 默认值与中台 app.config.DEV_SERVICE_TOKEN 相同
TIMEOUT = 10.0

# 契约测试换成 httpx.ASGITransport(中台 app)；正式运行为 None，走真实网络
transport: httpx.AsyncBaseTransport | None = None

# 每新建一个 httpx 客户端都会重新加载一遍 CA 证书（Windows 上约 0.3 秒）。网关每次工具调用要调中台三五次，
# 共用这一份，新建客户端就几乎不花时间
SSL_CONTEXT = httpx.create_ssl_context()


def client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        base_url=BACKEND_URL,
        transport=transport,
        timeout=TIMEOUT,
        verify=SSL_CONTEXT,
        headers={"Authorization": f"Bearer {SERVICE_TOKEN}"},
    )
