# D-226 测试服务器起 MCP 网关和 hys-shop，AI 店长能用

- 日期：2026-11-16
- 决定：
  - 测试服务器原来只有中台、运营端、PostgreSQL、对象存储四个容器，没有 MCP 网关和业务 MCP，商户端和 AI 店长对话一律回「AI 店长暂时不能用」（503）。
  - 新增 `deploy/compose/mcp.yml`：`mcp-gateway`（网关，8200）、`mcp-shop`（hys-shop，8205）两个容器，共用 `mcp/Dockerfile` 打的镜像 `hys-community-mcp`，只在容器网络里访问、不开端口，和中台配同一个 `SERVICE_TOKEN`。根目录 `docker-compose.yml` 加一行 include。
  - `deploy/deploy.sh`：构建时带上 MCP 镜像；重启后重读 hys-shop 的工具清单（`app.agent.register`），工具改了不用再手工刷新。
  - 中台连网关的地址 `MCP_GATEWAY_URL`、AI 店长的智能体令牌 `SHOP_MANAGER_TOKEN`（只能调 hys-shop）放服务器 `.env`，做法见 `docs/deploy.md`「AI 店长」。
  - 这次只起 AI 店长要的 hys-shop。注册表里原有的 hys-identity、hys-ticket 等登记的是 `mcp-identity:9000` 这类没起的容器，居民端管家要用时照 `mcp.yml` 再加容器、改登记地址。
- 理由：用户 2026-11-16 要求 AI 店长在测试服务器上能用；网关和业务 MCP 按 CLAUDE.md 第 4 节只能经网关调，不能让中台直连 hys-shop 绕过鉴权和审计。
- 没选：在服务器上手工 nohup 起网关（重新部署、重启机器就没了，也没人知道它在跑）；中台直接调 hys-shop 内部接口（绕过网关的身份注入、审计和限流）。
- 谁同意：用户（2026-11-16）；部署和网关属 A，待 A 在 PR 里确认
- 关联：D-216、D-217、D-225；`deploy/compose/mcp.yml`、`mcp/Dockerfile`、`deploy/deploy.sh`、`docs/deploy.md`
