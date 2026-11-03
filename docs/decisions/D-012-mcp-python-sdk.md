# D-012 MCP 服务用官方 Python SDK

- 日期：2026-11-03
- 决定：各 MCP 服务用官方 Python SDK（PyPI 包 `mcp`）实现，具体版本在 A1-23 选型时写进依赖并补记到本条。
- 2026-11-03 补记（A1-23）：
  - 版本 `mcp==2.3.0`（2026-10-02 发布，当时最新），写在 `mcp/requirements.txt`；服务端用 `mcp.server.mcpserver.MCPServer`，客户端用 `mcp.Client`。
  - 传输方式用 Streamable HTTP：网关、各业务 MCP 都是独立 HTTP 服务，端点 `/mcp`；智能体运行时连网关，网关再连业务 MCP。不用 stdio（要和调用方同机同进程起，网关转发不了），不用 SSE（协议里已被 Streamable HTTP 取代）。
  - 目录：每个服务是 `mcp/` 下的一个 Python 包，目录名用下划线（`mcp/hys_ticket/`，服务名仍叫 `hys-ticket`），入口 `server.py`，在 `mcp/` 下用 `python -m <目录>.server` 启动。MCP 和 backend 分开装依赖，各是独立进程。
  - 本地端口：网关 8200，hello 样例 8201，之后的业务 MCP 从 8202 往后排。
  - 依赖冲突：`mcp==2.3.0` 经 `sse-starlette` 要求 `starlette>=0.49`，backend 现在的 `fastapi==0.115.6` 要求 `starlette<0.42`，装在同一个环境会把后端弄坏。所以 `mcp/` 用自己的虚拟环境（`mcp/.venv`）。
  - 2026-11-03 补记（A1-21）：智能体运行时在 backend 里要用 SDK 客户端，backend 已升到 `fastapi==0.162.0`（支持 starlette 1.x）并加上 `mcp==2.3.0`，冲突解除，全部测试通过。`mcp/` 仍保留自己的依赖清单（独立进程），本地可以继续用 `mcp/.venv`，也可以和 backend 装在同一个环境。
- 理由：和后端同为 Python，工具定义、鉴权、数据访问可以复用后端代码；官方 SDK 跟进协议更新。
- 谁同意：A、B
- 关联：A1-11、A1-23、A1-24、A1-25、`docs/mcp-tools.md`、`mcp/README.md`
