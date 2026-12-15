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
| DeepSeek API（`deepseek-flash`） | 智能体推理 | D-009 | 已接入（A1-26），A 的账号，预付费 |
| 阿里云百炼 `text-embedding-v4` / `qwen3-rerank` | 知识库嵌入、重排序 | D-010 | 已接入（A1-27），A 的账号，北京地域 |
| 阿里云百炼 千问 VL、通义万相、paraformer | 看图与文字识别、文生图 / 图生图 / 图生视频、录音转文字 | `docs/ai-models.md` | 已接入（A1-43～A1-47），同一个百炼密钥 |
| 对象存储 RustFS | 照片、录音、视频，一个服务一个桶 | D-100 | 自己部署（A1-48、A1-49），见 `docs/storage.md` |
| 阿里云短信 dysmsapi | 短信、语音外呼的真发通道 | D-236 | **待开通**：需要签名、模板报备，见 `docs/notify-providers.md` |
| 微信公众平台（模板消息） | 公众号模板消息 | D-236 | **阻塞中**：要先有公众号授权拿 openid（A3-03） |
| GitHub `azer-2025/community` | 代码、PR、CI、计划 Issue | D-006 | 使用中 |

智能体运行时用到的环境变量（默认值见 `backend/app/config.py`）：

| 变量 | 说明 |
|---|---|
| `ICTREK_API_KEY` | ICTrek 统一文本模型密钥，只放服务端；所有文字生成、规划、问答和工具调用都走 `glm-5.3/pro` |
| `ICTREK_BASE_URL` | 默认 `https://ai.ictrek.com/v1` |
| `ICTREK_MODEL` | 默认 `glm-5.3/pro`；以 `GET /v1/models` 实际返回为准 |
| `DASHSCOPE_API_KEY` | 百炼密钥，知识库嵌入、重排序和多模态模型（看图、生图、语音识别）用，找 A 要；本机设法同上 |
| `VAULT_LOCAL_VLM_URL`、`VAULT_LOCAL_VLM_MODEL`、`VAULT_LOCAL_VLM_API_KEY` | 急救卡识图专用节点的完整地址、OpenAI 兼容视觉模型名、可选的节点令牌。地址使用社区内网或回环 IP 字面量，路径为 `/v1/chat/completions`。地址或模型名未配置时返回 503。 |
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
| `SMS_PROVIDER`、`SMS_SIGN_NAME`、`SMS_TEMPLATES`、`SMS_DEFAULT_TEMPLATE` | 短信通道（D-236）：`aliyun` 表示用阿里云短信；签名必须是控制台审核过的；模板按功能配（`shop=SMS_100,...`）。没配全就仍记「只记录没发出」，原因写在 `notify_message.reason`，见 `docs/notify-providers.md` |
| `SMS_TEMPLATE_PARAM`、`VOICE_TEMPLATE_PARAM` | 报备模板里正文变量的名字，默认都是 `content` |
| `VOICE_TTS_CODE`、`VOICE_CALLED_SHOW` | 语音外呼的 TTS 模板编号、控制台绑定的主叫号码。呼救链路（银发守护）靠它打电话 |
| `SMS_TEST_WHITELIST` | 测试环境白名单：填了就只有这些号码真发（A3-25），其余仍只记录 |
| `ALIYUN_SMS_ENDPOINT` | 默认 `https://dysmsapi.aliyuncs.com/`，国内不用改 |

启用急救卡识图前，为专用节点禁用公网出口、远端遥测、请求正文日志和推理资料保留。中台容器须能直连该节点。在容器内，回环 IP 指容器自身。同主机的其他进程请使用容器可访问的专用内网 IP。节点跨机器时应使用能验证 IP 证书的 HTTPS。入口如有反向代理，应关闭该上传路由的请求落盘和正文日志。

## 密钥管理（A1-28）

密钥只放环境变量，不进仓库：本机放用户环境变量（或本机 `.env`），测试服务器放 `/opt/hys-community/.env`（只有 root 能读）。代码只通过 `backend/app/config.py` 的 `os.getenv` 读取。CI 不需要真密钥：测试里用假密钥和 `httpx.MockTransport`。

现有业务代码里的 `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL` 是兼容名，分别取 `ICTREK_*` 的值。`DASHSCOPE_API_KEY` 只保留给当前 ICTrek 模型不支持的识图、OCR、语音识别、向量检索和图片生成。

| 密钥 | 用途 | 账号 / 保管人 | 放在哪里 |
|---|---|---|---|
| `ICTREK_API_KEY` | 所有文本类 AI 与智能体工具调用 | A 的 ICTrek 账号 | 服务器 `.env`；本机只放进程环境变量 |
| `DASHSCOPE_API_KEY` | 百炼嵌入、重排序、多模态模型（只用百炼 API Key，**不用**阿里云 AccessKey） | A 的阿里云账号，北京地域 | 同上 |
| `SECRET_KEY` | 后台登录令牌签名 | A | 服务器 `.env`；本机用开发默认值即可。`DEV_MODE=0` 时没配或还是示例值，后端拒绝启动 |
| `POSTGRES_PASSWORD` | 服务器数据库 | A | 服务器 `.env` |
| `STORAGE_SECRET_KEY` | 对象存储（RustFS）的密钥 | A | 服务器 `.env`；本机用开发默认值即可。`DEV_MODE=0` 时还是默认值，后端拒绝启动 |
| `MCP_GATEWAY_TOKEN` | 智能体令牌（A2-13），网关按它认智能体、限定可调用的服务 | A 签发 | 服务器 `.env`；本机用 `python -m app.agent.token` 自己签 |
| `SHOP_MANAGER_TOKEN` | 商户端 AI 店长对话的智能体令牌（D-216） | A 签发（范围 `hys-shop`） | 服务器 `.env`；本机自己签 |
| `SERVICE_TOKEN` | 服务令牌：中台内部接口 `/api/internal/*` 只认它（A2-06、A2-07） | A | 服务器 `.env`，中台和 MCP 服务读同一个；本机用开发默认值即可。没设或还是默认值时部署脚本拒绝部署，`DEV_MODE=0` 时后端拒绝启动 |
| `OPERATOR_TOKEN` | 运营端开放接口 `/api/open/*` 只认它：中台带着居民编号来查服务、下单（D-115） | A | 服务器 `.env`，中台和运营端读同一个；本机用开发默认值即可。没设或还是默认值时部署脚本拒绝部署，`DEV_MODE=0` 时中台拒绝启动 |
| `ALIYUN_ACCESS_KEY_ID`、`ALIYUN_ACCESS_KEY_SECRET` | 短信、语音外呼（D-236）。**必须用单独一个 RAM 子账号**，只授 `dysmsapi:SendSms`、`dysmsapi:SingleCallByTts`，不要用主账号 AccessKey | A 的阿里云账号 | 服务器 `.env`；本机测试不用填（测试用 MockTransport） |
| `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、`WECHAT_TEMPLATE_ID` | 公众号模板消息（D-236）。要等公众号授权（A3-03）能拿到 openid 才有意义 | A | 服务器 `.env` |
| `WECHAT_PAY_APIV3_KEY`、`WECHAT_PAY_PRIVATE_KEY_FILE` | 居民 App 微信支付。APIv3 密钥用于解密通知，商户私钥用于签名 | 商户平台管理员及部署负责人 | 密钥存正式环境 `.env`，私钥文件通过只读目录挂载。见 [居民 App 微信支付](resident-app-wechat-pay.md) |
| `DEPLOY_SSH_KEY` | 合并后自动部署用的 SSH 私钥（A2-05），在服务器上只能执行部署脚本 | A | GitHub 仓库 Actions Secrets；不在任何人电脑上留存，换法见 `docs/deploy.md`「自动部署怎么接的」 |

**怎么给**：A 当面或用私聊发给对方，不贴进 Issue、PR、提交信息、截图和聊天群。对方收到后设成本机用户环境变量，不要存进仓库目录下的文件（`.env` 除外，它被 `.gitignore` 排除）。

**防误提交**：`.gitignore` 排除 `.env` 和 `.env.*`（`.env.example` 除外，里面只写变量名、不写值）；CI 的 `secret-scan` 用 gitleaks 扫全部提交历史，发现密钥就红叉（规则在 `.gitleaks.toml`：gitleaks 默认规则，加上 DeepSeek 和百炼的密钥格式）。误报的行末尾加注释 `gitleaks:allow`。注意 CI 是推送之后才跑，提交前自己看一眼 `git diff --cached`。

**泄露了怎么办**（密钥进了仓库、截图或别人能看到的地方）：

1. 马上告诉 A，A 在控制台作废旧密钥、生成新密钥（DeepSeek 在 platform.deepseek.com 的 API keys 页，百炼在百炼控制台的 API Key 管理页）。**先作废再说别的**，删提交不能代替作废：推到 GitHub 后就算删掉，也可能已经被抓取。
2. 更新服务器 `.env` 并重启后端，更新两人本机环境变量。
3. 看一眼对应账号的用量和账单有没有异常。
4. 在 `docs/decisions/` 里新写一条决定：哪天、哪个密钥、怎么泄露的、已作废。

### ICTrek-only（可选）

- 设置 AI_PROVIDER=ictrek 后，居民端的文本、工具调用和显式提交的看图/OCR，以及运营端的文本，统一使用 ICTREK_API_KEY。该模式固定使用 https://ai.ictrek.com/v1。
- 默认文本模型为 glm-5.3/pro，看图为 gpt-5.6-terra/fast。可配置账号已开通的 ICTREK_MODEL、ICTREK_VISION_MODEL；密钥只放后端运行环境，不进仓库。
- 此模式不回退到百炼。出图、换装、视频、音频转写和嵌入检索仍需要相应的专用接口与模型权限，不用聊天模型代替，不自动批量提交历史相册。
- AI_PROVIDER=legacy 是默认行为：保留主分支原有的 ICTrek 文本和独立百炼媒体配置。
