# 环境

各环境的地址、端口和服务。**这里不写任何密码、密钥**：服务器登录用 SSH 密钥，数据库密码和 `SECRET_KEY` 只在服务器的 `.env` 里，需要时找 A。

## 一览

| 环境 | 后台地址 | 接口文档 | 数据库 | 用途 |
|---|---|---|---|---|
| 本地 | http://127.0.0.1:8100/ | http://127.0.0.1:8100/docs | SQLite `backend/data/community.db` | 自己开发、调试 |
| 本地前端热更新 | http://127.0.0.1:5173/ | — | 同上（`/api` 转发到 8100） | 改后台页面 |
| 本地对象存储 | http://127.0.0.1:9000（RustFS，健康检查 `/health/ready`） | — | `%LOCALAPPDATA%\hys-rustfs\data` | 照片等文件，启动见 `docs/storage.md` |
| 本地 MCP | 网关 http://127.0.0.1:8200/mcp（健康检查 `/health`），hello 样例 8201 | — | — | 智能体联调，启动见 `mcp/README.md` |
| 测试 | http://39.103.58.134:8100/ | http://39.103.58.134:8100/docs | PostgreSQL 16（容器内，不对外） | 合并后演示、联调、给物业看 |
| 正式 | 未建 | — | — | W7 试点上线前建 |

本地怎么跑见 `README.md`「本地运行」。本地和测试环境都是开发模式（`DEV_MODE=1`），自动灌演示数据，演示账号见 `README.md`。联调用固定编号的联调数据（900001 起，`python -m app.fixtures` 重置），见 `README.md`「联调数据」。

## 测试环境

| 项 | 值 |
|---|---|
| 服务器 | 阿里云 ECS，华北2（北京），39.103.58.134，2 核 3.5G、40G 系统盘，Ubuntu |
| 代码目录 | `/opt/hys-community`（只读部署密钥拉取 `main`，服务器上不改代码） |
| 配置 | `/opt/hys-community/.env`（不进仓库，只有 root 能读） |
| 容器 | `hys-community-app-1`：中台接口 + 管理后台，宿主机端口 8100<br>`hys-community-postgres-1`：PostgreSQL 16（`pgvector/pgvector:pg16`，带向量扩展），只在容器网络内，不对外开端口<br>`hys-community-storage-1`：对象存储 RustFS（`rustfs/rustfs:1.0.4`），宿主机端口 9000（A1-48 起，部署后才有） |
| 数据 | Docker 数据卷 `hys-community_pgdata`、`hys-community_storagedata`（删容器不丢；删卷数据就没了） |
| 健康检查 | http://39.103.58.134:8100/api/health 返回 `{"ok": true, ...}` |
| 时区 | Asia/Shanghai |
| 对外端口 | 阿里云安全组入方向放行；本项目用 **8100**，部署对象存储后加 **9000**（手机直传照片）。上域名和 HTTPS（A1-18）时存储也要换成 https 子域名，不然浏览器会拦直传和看图，见 `docs/storage.md`「上 HTTPS 以后」 |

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
| 推理模型中转（OpenAI 兼容，模型 `registered/DeepSeek-V4.1-Flash-1017`） | 智能体推理、看图与文字识别、文生图（Responses API / Chat Completions / Images API） | D-009 | 已接入，地址 `http://192.168.10.123:31000/v1`，密钥由 A 保管 |
| 阿里云百炼 `text-embedding-v4` / `qwen3-rerank` | 知识库嵌入、重排序 | D-010 | 已接入（A1-27），A 的账号，北京地域 |
| 阿里云百炼 万相 / paraformer | 图生图（修复/上色/证件照）、人像风格重绘、图生视频、录音转文字 | `docs/ai-models.md` | 已接入（A1-43～A1-47），同一个百炼密钥 |
| 对象存储 RustFS | 照片、录音、视频，一个服务一个桶 | D-100 | 自己部署（A1-48、A1-49），见 `docs/storage.md` |
| GitHub `azer-2025/community` | 代码、PR、CI、计划 Issue | D-006 | 使用中 |

智能体运行时用到的环境变量（默认值见 `backend/app/config.py`）：

| 变量 | 说明 |
|---|---|
| `AI_API_KEY` | 必填，推理模型中转的密钥，找 A 要；Windows 本机设成用户环境变量：`[Environment]::SetEnvironmentVariable('AI_API_KEY', '<密钥>', 'User')`，重开终端生效 |
| `AI_BASE_URL` | 中转地址，默认 `http://192.168.10.123:31000/v1` |
| `AI_MODEL` | 默认 `registered/DeepSeek-V4.1-Flash-1017` |
| `AI_PROTOCOL` | `responses`（默认，OpenAI Responses API）或 `chat`（Chat Completions）；中转不认时自动换另一个再试。老名字 `DEEPSEEK_API_KEY`/`DEEPSEEK_BASE_URL`/`DEEPSEEK_MODEL` 仍可用，作为回退 |
| `AI_VISION_MODEL`、`AI_OCR_MODEL`、`AI_IMAGE_MODEL` | 看图、文字识别、文生图用的模型名；默认都跟 `AI_MODEL` 一样，中转用别的模型名时单独填 |
| `DASHSCOPE_API_KEY` | 百炼密钥，图生图（修复/上色/证件照）、人像风格重绘、图生视频、录音转文字、知识库嵌入和重排序用，找 A 要；本机设法同上 |
| `EMBEDDING_MODEL`、`RERANK_MODEL` | 默认 `text-embedding-v4`、`qwen3-rerank` |
| `MCP_GATEWAY_URL` | 默认 `http://127.0.0.1:8200/mcp` |
| `MCP_GATEWAY_TOKEN` | 智能体令牌：运行时连网关时带上，没有或已停用网关返回 401（A2-13）。管理后台「审计与计量 → 智能体令牌」或 `python -m app.agent.token` 签发，见 `agents/README.md`「新增一个智能体」 |
| `SHOP_MANAGER_TOKEN` | 商户端「AI 店长」对话用的智能体令牌（D-216）：给 shop-manager 签一个范围含 `hys-shop` 的令牌；没配时对话接口返回 503，商户端照实显示「AI 店长暂时不能用」 |
| `SERVICE_TOKEN` | 服务令牌：MCP 网关和业务 MCP 调中台内部接口 `/api/internal/*` 用，中台和 MCP 服务配同一个值；本机用开发默认值即可（A2-06，D-110） |
| `OPERATOR_URL`、`OPERATOR_TOKEN`、`OPERATOR_COMMUNITY` | 中台调运营端（`operator/`）开放接口 `/api/open/*`：生活助手的服务、下单、订单（D-115）。本机默认 `http://127.0.0.1:8300`、开发默认令牌、`澍园小区`；运营端没起时生活助手返回 502「运营平台连不上」 |
| `GATEWAY_RATE_LIMIT` | 网关：每个智能体每分钟最多调几次工具，默认 60，超了返回 `rate_limited`（A2-20，D-112） |
| `IDEMPOTENCY_TTL_HOURS` | 中台：写类工具的幂等键保留多久，默认 24 小时（A2-21，D-112） |
| `RESIDENT_TOKEN_TTL_HOURS` | 中台：居民会话令牌有效期，默认 720 小时（30 天）。用 `SECRET_KEY` 派生的密钥签名，换 `SECRET_KEY` 后居民要重新登录（A2-17，D-112） |
| `MERCHANT_TOKEN_TTL_HOURS` | 中台：商户令牌有效期，默认 168 小时（7 天）。和后台、居民令牌各用一把由 `SECRET_KEY` 派生的密钥签名，互相冒充不了；商户账号或商户停用后每次请求查库立即生效（B2-33，D-201） |
| `AGENT_MAX_TURNS`、`AGENT_TIMEOUT_SECONDS` | 每句话最多调几次模型（默认 6）、总时限秒数（默认 60） |

## 密钥管理（A1-28）

密钥只放环境变量，不进仓库：本机放用户环境变量（或本机 `.env`），测试服务器放 `/opt/hys-community/.env`（只有 root 能读）。代码只通过 `backend/app/config.py` 的 `os.getenv` 读取。CI 不需要真密钥：测试里用假密钥和 `httpx.MockTransport`。

| 密钥 | 用途 | 账号 / 保管人 | 放在哪里 |
|---|---|---|---|
| `AI_API_KEY` | 智能体推理（OpenAI 兼容中转） | A | A、B 本机用户环境变量；服务器 `.env` |
| `DASHSCOPE_API_KEY` | 百炼嵌入、重排序、多模态模型（只用百炼 API Key，**不用**阿里云 AccessKey） | A 的阿里云账号，北京地域 | 同上 |
| `SECRET_KEY` | 后台登录令牌签名 | A | 服务器 `.env`；本机用开发默认值即可。`DEV_MODE=0` 时没配或还是示例值，后端拒绝启动 |
| `POSTGRES_PASSWORD` | 服务器数据库 | A | 服务器 `.env` |
| `STORAGE_SECRET_KEY` | 对象存储（RustFS）的密钥 | A | 服务器 `.env`；本机用开发默认值即可。`DEV_MODE=0` 时还是默认值，后端拒绝启动 |
| `MCP_GATEWAY_TOKEN` | 智能体令牌（A2-13），网关按它认智能体、限定可调用的服务 | A 签发 | 服务器 `.env`；本机用 `python -m app.agent.token` 自己签 |
| `SHOP_MANAGER_TOKEN` | 商户端 AI 店长对话的智能体令牌（D-216） | A 签发（范围 `hys-shop`） | 服务器 `.env`；本机自己签 |
| `SERVICE_TOKEN` | 服务令牌：中台内部接口 `/api/internal/*` 只认它（A2-06、A2-07） | A | 服务器 `.env`，中台和 MCP 服务读同一个；本机用开发默认值即可。没设或还是默认值时部署脚本拒绝部署，`DEV_MODE=0` 时后端拒绝启动 |
| `OPERATOR_TOKEN` | 运营端开放接口 `/api/open/*` 只认它：中台带着居民编号来查服务、下单（D-115） | A | 服务器 `.env`，中台和运营端读同一个；本机用开发默认值即可。没设或还是默认值时部署脚本拒绝部署，`DEV_MODE=0` 时中台拒绝启动 |
| `DEPLOY_SSH_KEY` | 合并后自动部署用的 SSH 私钥（A2-05），在服务器上只能执行部署脚本 | A | GitHub 仓库 Actions Secrets；不在任何人电脑上留存，换法见 `docs/deploy.md`「自动部署怎么接的」 |

**怎么给**：A 当面或用私聊发给对方，不贴进 Issue、PR、提交信息、截图和聊天群。对方收到后设成本机用户环境变量，不要存进仓库目录下的文件（`.env` 除外，它被 `.gitignore` 排除）。

**防误提交**：`.gitignore` 排除 `.env` 和 `.env.*`（`.env.example` 除外，里面只写变量名、不写值）；CI 的 `secret-scan` 用 gitleaks 扫全部提交历史，发现密钥就红叉（规则在 `.gitleaks.toml`：gitleaks 默认规则，加上 DeepSeek 和百炼的密钥格式）。误报的行末尾加注释 `gitleaks:allow`。注意 CI 是推送之后才跑，提交前自己看一眼 `git diff --cached`。

**泄露了怎么办**（密钥进了仓库、截图或别人能看到的地方）：

1. 马上告诉 A，A 在模型服务商（推理中转）或百炼控制台作废旧密钥、生成新密钥（百炼在百炼控制台的 API Key 管理页）。**先作废再说别的**，删提交不能代替作废：推到 GitHub 后就算删掉，也可能已经被抓取。
2. 更新服务器 `.env` 并重启后端，更新两人本机环境变量。
3. 看一眼对应账号的用量和账单有没有异常。
4. 在 `docs/decisions/` 里新写一条决定：哪天、哪个密钥、怎么泄露的、已作废。
