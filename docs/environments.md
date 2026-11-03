# 环境

各环境的地址、端口和服务。**这里不写任何密码、密钥**：服务器登录用 SSH 密钥，数据库密码和 `SECRET_KEY` 只在服务器的 `.env` 里，需要时找 A。

## 一览

| 环境 | 后台地址 | 接口文档 | 数据库 | 用途 |
|---|---|---|---|---|
| 本地 | http://127.0.0.1:8100/ | http://127.0.0.1:8100/docs | SQLite `backend/data/community.db` | 自己开发、调试 |
| 本地前端热更新 | http://127.0.0.1:5173/ | — | 同上（`/api` 转发到 8100） | 改后台页面 |
| 本地 MCP | 网关 http://127.0.0.1:8200/mcp（健康检查 `/health`），hello 样例 8201 | — | — | 智能体联调，启动见 `mcp/README.md` |
| 测试 | http://39.103.58.134:8100/ | http://39.103.58.134:8100/docs | PostgreSQL 16（容器内，不对外） | 合并后演示、联调、给物业看 |
| 正式 | 未建 | — | — | W7 试点上线前建 |

本地怎么跑见 `README.md`「本地运行」。本地和测试环境都是开发模式（`DEV_MODE=1`），自动灌演示数据，演示账号见 `README.md`。

## 测试环境

| 项 | 值 |
|---|---|
| 服务器 | 阿里云 ECS，华北2（北京），39.103.58.134，2 核 3.5G、40G 系统盘，Ubuntu |
| 代码目录 | `/opt/hys-community`（只读部署密钥拉取 `main`，服务器上不改代码） |
| 配置 | `/opt/hys-community/.env`（不进仓库，只有 root 能读） |
| 容器 | `hys-community-app-1`：中台接口 + 管理后台，宿主机端口 8100<br>`hys-community-postgres-1`：PostgreSQL 16（`pgvector/pgvector:pg16`，带向量扩展），只在容器网络内，不对外开端口 |
| 数据 | Docker 数据卷 `hys-community_pgdata`（删容器不丢；删卷数据就没了） |
| 健康检查 | http://39.103.58.134:8100/api/health 返回 `{"ok": true, ...}` |
| 时区 | Asia/Shanghai |
| 对外端口 | 阿里云安全组入方向放行；本项目只用 **8100** |

同一台服务器上还有别的项目（占用 80、443、8080 等端口和各自的容器、nginx 配置），**只动 `/opt/hys-community` 和 `hys-community-*` 容器**，别的不要碰。

### 部署与日志

- 部署：`ssh root@39.103.58.134 "bash /opt/hys-community/deploy/deploy.sh"`，详见 `docs/deploy.md`
- 看日志：`cd /opt/hys-community && docker compose logs -f app`（最近 200 行：`--tail 200`）
- 看状态：`docker compose ps`
- 进数据库：`docker compose exec postgres psql -U hys hys`

### 谁能登录

| 人 | 方式 | 状态 |
|---|---|---|
| A | root，SSH 密钥 | 已开通 |
| B | 个人账号 + docker 组，SSH 密钥 | 待开通（A1-19，B 把 SSH 公钥发给 A） |

## 外部服务

| 服务 | 用途 | 决策 | 状态 |
|---|---|---|---|
| DeepSeek API（`deepseek-flash`） | 智能体推理 | D-009 | 已接入（A1-26），A 的账号，预付费 |
| 阿里云百炼 `text-embedding-v4` / `qwen3-rerank` | 知识库嵌入、重排序 | D-010 | 已接入（A1-27），A 的账号，北京地域 |
| GitHub `azer-2025/community` | 代码、PR、CI、计划 Issue | D-006 | 使用中 |

API 密钥只放服务器 `.env` 和各自本机的环境变量，不进仓库（A1-28）。

智能体运行时用到的环境变量（默认值见 `backend/app/config.py`）：

| 变量 | 说明 |
|---|---|
| `DEEPSEEK_API_KEY` | 必填，找 A 要；Windows 本机设成用户环境变量：`[Environment]::SetEnvironmentVariable('DEEPSEEK_API_KEY', '<密钥>', 'User')`，重开终端生效 |
| `DEEPSEEK_MODEL` | 默认 `deepseek-flash` |
| `DASHSCOPE_API_KEY` | 百炼密钥，知识库嵌入和重排序用，找 A 要；本机设法同上 |
| `EMBEDDING_MODEL`、`RERANK_MODEL` | 默认 `text-embedding-v4`、`qwen3-rerank` |
| `MCP_GATEWAY_URL` | 默认 `http://127.0.0.1:8200/mcp` |
| `MCP_GATEWAY_TOKEN` | 网关令牌，A2-13 做鉴权后必填 |
| `AGENT_MAX_TURNS`、`AGENT_TIMEOUT_SECONDS` | 每句话最多调几次模型（默认 6）、总时限秒数（默认 60） |
