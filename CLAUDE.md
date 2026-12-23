# CLAUDE.md · 汉阳澍数字社区编码规范

人和 AI 助手在这个仓库里改代码前都先读这一页。项目背景与运行方式见 `README.md`，计划与分工见计划表。

## 1. 功能分工（谁改、谁审）

按功能分工，不按目录分工：一个功能从中台接口、数据表、MCP 工具、居民端 / 师傅端 / 后台页面到智能体提示词，都由同一个人做完；另一人审核。所以两人都会改 `backend/`、`mcp/`、`web/`、`agents/`，`.github/CODEOWNERS` 对全仓库都是「谁开 PR，就请对方审」。

功能域与负责人如下；每个功能点的编号、具体做法、完成标准和周次见计划表（`汉阳澍数字社区_按功能分工计划表.xlsx`）。

| 功能域 | 范围 | 负责 |
|---|---|---|
| 工程底座 | 仓库、CI、代码规范、契约测试框架、本规范 | A |
| 测试环境与部署 | 测试服务器、部署流水线、数据库迁移、调用链日志 | A |
| MCP 网关 | 智能体调用业务能力的统一入口：鉴权、身份注入、审计、限流 | A |
| 大模型与编排 | 模型 API、智能体运行时（D-013）、私有化部署与评估 | A |
| 居民身份与绑定 | 公众号授权、手机号验证、绑定房屋、身份 MCP | A |
| 报修建单 | 一句话 + 照片报修、智能体追问建单、表单报修、后台手工建单 | A |
| 自动派单 | 按技能、排班、负荷自动派单，主管改派，派单 MCP | A |
| 时限与超时 | 定时任务、超时改派、时限预警、超时统计 | A |
| 消息通知 | 短信 / 模板消息 / 外呼的统一通道与消息通知 MCP | A |
| 呼救设备接入 | 设备抽象、模拟器、厂商对接、在线与电量 | A |
| 呼救链路 | 按键 → 家属 → 值班 → 特急工单、实时推送、银发守护 MCP | A |
| 未报平安 | 每日报平安、两段式提醒、外出暂停 | A |
| 审计与计量 | 审计查询、计量核对、智能体与 MCP 服务管理 | A |
| 安全与运维 | 密钥、安全自查、监控、备份、上线与回滚、线上后端问题 | A |
| 后台账号与权限 | 员工登录、角色菜单、改密、账号管理、操作日志 | B |
| 房屋与居民档案 | 楼栋房屋台账、居民、导入、激活统计 | B |
| 居民端框架与对话 | 居民 H5 工程、首页、对话接口与对话页、适老化 | B |
| 物业客服问答 | FAQ 知识库、物业客服智能体、问答评测 | B |
| 工单进度与催单 | 我的工单、查进度与催单（含对应 MCP 工具）、取消、后台工单看板 | B |
| 师傅端 | 师傅 H5：登录、接单、到场、完工、师傅档案录入 | B |
| 评价与回访 | 完工评价、差评提醒、满意度统计 | B |
| 老人档案与授权 | 老人、家属联系人、授权书、健康信息同意 | B |
| 值班告警处置 | 值班告警页、处置与结案、值班大屏 | B |
| 设备管理 | 设备登记绑定、状态展示、入户安装记录 | B |
| 通知与活动 | 后台发布、居民浏览报名、通知与活动 MCP | B |
| 家庭管家智能体 | 居民主入口智能体：意图分流、挂接各 MCP、评测 | B |
| 人工转接与坐席 | 人工转接 MCP、坐席接待、下班排队 | B |
| 看板与数据导出 | 概览看板、运营日报、导出与验收数据、线上前端问题 | B |

一期新增的服务、新端和公共底座（按 Issue #55，A1-42）。后端域名在 `backend/app/` 各包里用同一个名字；居民端、企业端页面放在各端的 `services/<域>/` 下；MCP、智能体目录和完整对照见 `docs/ownership.md` 第 4 节。

| 服务 / 端 | 对象 | 负责 | 后端域 | 用在哪个端 |
|---|---|---|---|---|
| AI 相册 | 家庭居民 | A | `album` | 居民端 |
| AI 家庭安防 | 家庭居民 | A | `security_home` | 居民端 + 设备 |
| AI 问诊（健康咨询与导诊） | 银发 / 医疗 | A | `health` | 居民端 + 卫生服务中心工作台 |
| AI 用药提醒 | 银发 / 医疗 | A | `medication` | 居民端 + 外呼 |
| 跌倒识别、设备接入 | 银发 | A | `devices` | 设备 + 后台 |
| AI 视频巡检 | 物业 | A | `patrol` | 后台 + 摄像头 |
| 物业缴费、支付 | 家庭居民 | A | `bills`、`payments` | 居民端（家庭管家缴费） |
| 企业知识库、AI 办公助手、企业端壳子 | 写字楼企业 | A | `enterprise_kb`、`office`、`enterprise` | 企业端 `web/enterprise/` |
| 多模态模型（看图、生图、语音识别）、对象存储 | 公共底座 | A | `backend/app/ai/`、`backend/app/storage/`（D-100，`docs/storage.md`） | — |
| AI 绘画 | 家庭居民 | B | `drawing` | 居民端 |
| AI 生活助手、服务商端 | 家庭居民 | B | `life` | 居民端 + 服务商端 |
| AI 惠民政策助手 | 家庭居民 | B | `policy` | 居民端 |
| AI 成长伙伴 | 儿童 | B | `study` | 居民端（儿童模式） |
| AI 网格助手 | 物业 / 社区 | B | `grid` | 后台 + 手机 |
| AI 店长、商户端壳子 | 商户 | B | `shop`、`merchant` | 商户端 `web/merchant/` |
| AI 营销内容 | 商户 | B | `marketing` | 商户端 + 居民端「周边好店」 |
| 政策申报助手 | 写字楼企业 | B | `policy_apply` | 企业端（B 的目录 `services/policy-apply/`） |
| 快递（家庭管家查快递） | 家庭居民 | B | `parcels` | 居民端对话 |
| 家庭管家智能体接入各服务、居民端壳子 | 家庭居民 | B | — | 居民端 `web/resident/` |

每个文件归谁、新功能的文件放哪，见 `docs/ownership.md`。后端一个功能域在 `models/`、`routers/`、`rules/`、`services/`、`serial/`、`seed/` 里各一个同名文件（没有的就不建），新增功能域只加文件，不改任何汇总文件；MCP 放 `mcp/hys_<功能>/`（目录名用下划线，见 D-012），智能体放 `agents/<智能体>/`。

后台 `web/admin/` 已按页面拆分（B1-27～B1-30）：新增页面只加 `pages/<功能>/` 目录，不改 `App.tsx`、`nav.ts`，做法见 `web/admin/README.md`。改 `docs/ownership.md` 第 5 节列出的有唯一维护人的文件时：

- 只加自己功能的部分（新表、新字段、新路由、新菜单项、新类型），不顺手重排、改名或格式化别人的代码，减少冲突。
- 改了会影响对方功能的公共部分（已有表字段、`components/` 组件、`styles/base.css` 已有样式、`api/client.ts` 请求方法、已有规则），在 PR 描述里写明影响到哪些页面或接口，对方审核时要回归自己的功能。
- 要改对方功能里的代码（不是公共文件），先跟对方说一声或提 Issue 指派给对方；确实要自己改的，PR 描述写明原因。
- 用对方功能提供的接口或 MCP 工具，不够用就提 Issue 给对方，不在自己这边绕过或拼凑。
- 前端只通过 HTTP 接口拿数据。

## 2. 分支、PR 与提交信息

- 不直接推送 `main`（仓库没开分支保护，靠约定），一律走 PR。个人分支命名 `a/功能`、`b/功能`，如 `a/ticket-mcp`、`b/resident-h5`。
- 一个功能点一个 PR；同一功能里连着做的几个功能点可以合成一个 PR，描述里列全编号。标题写「编号 功能点」（编号即计划表里的 `A3-07`、`B5-24`、`AB4-02`，如「A3-07 create_ticket 工具」）或「类型: 摘要」，CI 的 `pr-title` 会检查；按 PR 模板填写改了什么、怎么测的。
- 开工先拉取 `main`；提 PR 前先合并最新 `main`，冲突由提 PR 的人解决。
- 合并前两条都要满足：PR 上显示的 CI 检查全绿（见下表）；**对方在 PR 上点了 Approve**。不合并自己没被审过的 PR——仓库没开分支保护，GitHub 不会拦，靠两人自觉。审核不设时限，对方看到就审（D-008）；审核意见改完后请对方再看一次。
- CI 按端拆成多个 workflow（`.github/workflows/ci-<端>.yml`，A1-41），改到哪些路径就跑哪些检查，没改到的不跑、PR 上也不显示。必过检查：

  | 改动路径 | 必须全绿的检查 |
  |---|---|
  | 任何改动 | `secret-scan`、`pr-title`、`pr-standard`（完成标准与「怎么测的」，见 `.github/plan/README.md`） |
  | `backend/`、`docs/`、`agents/` | `backend-test`、`backend-migrate-pg`；改了 `backend/` 还要 `mcp-test`（契约测试连中台） |
  | `web/admin/` | `admin-build` |
  | `mcp/`、`docs/mcp-tools/` | `mcp-test` |
  | `web/resident/` | `resident-build` |
  | `web/merchant/` | `merchant-build` |
  | `web/merchant-admin/` | `merchant-admin-build` |
  | `web/enterprise/` | `enterprise-build` |
  | `operator/` | `operator-test`、`operator-build`（运营端，D-211） |
  | `web/admin/`、`web/resident/`、`web/merchant/`、`backend/`、`operator/backend/` | `ui-check`（逐页截图 + 白屏、报错、接口 5xx、溢出、滚动条、贴边，见 `.github/ui-check/README.md`，D-127） |

  新端建目录时，由 A 照 `ci-merchant.yml` 加一个 workflow 并补进上表；各端 `package.json` 要有 `lint`（`biome ci .`）和 `build`（`tsc --noEmit && vite build`）。
- 周计划拆成任务 issue、任务看板、PR 合并后自动勾周计划，见 `.github/plan/README.md`（D-127）。PR 描述「编号」一栏写全编号，CI 才能贴出完成标准、关联任务。
- 提交信息格式：`类型: 摘要`，摘要用中文写清改了什么。

  | 类型 | 用于 |
  |---|---|
  | `feat` | 新功能 |
  | `fix` | 修 bug |
  | `refactor` | 不改行为的重构 |
  | `docs` | 只改文档 |
  | `test` | 只改测试 |
  | `chore` | 依赖、配置、构建等杂项 |

  例：`feat: 工单 MCP 增加 rate_ticket`、`fix: 超时改派重复通知师傅`。

## 3. 业务规则双写

业务规则同时存在两处，**必须在同一个 PR 里一起改**：

- `docs/rules/<域>.md`：给人看的规则，需物业确认（找物业确认由 B 负责）；
- `backend/app/rules/<域>.py`：代码里用的常量——报修分类与技能 `CATEGORIES`、紧急度 `URGENCY`、处理时限 `URGENCY_LIMIT`、接单超时、工单状态流转、告警升级时间、角色 `ROLES` 等。

谁的功能要改规则，谁就在同一个 PR 里把两处一起改，对方审核。`backend/tests/test_rules_<域>.py` 会比对两边（分类、紧急度与时限、接单超时、工单状态、呼救升级时间、处置结果），不一致 CI 就失败；规则文档改了表格结构，测试也要跟着改。代码里不允许出现写死的时限、分类或角色名，一律引用 `app/rules/` 下对应的文件。新增一个域的规则要同时加文档、代码、比对测试三个文件，`test_rules_pairing.py` 检查三者一一对应。

## 4. MCP 规范

- 工具定义以 `docs/mcp-tools/<服务>.md` 为准（一个服务一个文件，格式见同目录 `README.md`）：**先改文档、两人同意并记入决策记录（`docs/decisions/`，A 用 D-100 起、B 用 D-200 起），再写代码**。`mcp/tests/test_tools_doc.py` 会把文档和写好的服务逐个工具比对。
- 居民身份不作为工具参数：网关从居民会话令牌解析出 `user_id`、`household_id`，连同 `agent`、`trace_id` 注入调用上下文，工具只从上下文取；参数里这几个名字和 `resident_id` 网关一律丢掉（A2-17～A2-19，D-112）。
- 返回统一为 `{"ok": true, "data": ...}` 或 `{"ok": false, "error": {"code": "...", "message": "给居民看的一句话"}}`。
- 风险等级：读 / 写 / 交易。写和交易类工具必须带参数 `idempotency_key`，同一个键只执行一次由网关保证；网关按智能体限流（A2-20、A2-21）。网关只转发中台注册表里登记过的工具，本地新服务用 `python -m app.agent.register` 登记（A2-15）。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库。给 MCP 用的接口写成内部接口：在 `routers/<域>.py` 里另建 `internal = APIRouter(prefix="/<域>")`，自动挂到 `/api/internal/<域>/...`，只认服务令牌 `SERVICE_TOKEN`，后台账号的令牌调不了（A2-07，D-110）。`hys.backend.client()` 自动带服务令牌。
- 每次调用由网关写审计日志（`backend/app/models/audit.py` 的 `AuditLog`），工具自己不另记。
- 每个工具都要有契约测试（一组输入 → 输出用例），接进 CI。用 `mcp/hys/testing.py` 的 `call(..., identity=resident)` 像网关一样带身份调用，`assert_ok` / `assert_error` 检查返回格式；`backend`、`resident` 夹具（`mcp/conftest.py`）起测试库、给出测试库里的居民身份。写法见 `mcp/README.md`「契约测试」。
- 工具里身份用 `hys.identity.current_identity(ctx)` 取，返回用 `hys.result` 的 `ok()` / `error()` 拼，调中台用 `hys.backend.client()`。
- 时间一律 ISO 8601 带时区。

## 5. 后端约定（`backend/`）

- 一个功能域一个文件：接口 `app/routers/<域>.py`、表结构 `app/models/<域>.py`、跨接口复用的业务逻辑 `app/services/<域>.py`、模型转 JSON `app/serial/<域>.py`、演示数据 `app/seed/<域>.py`（见 `docs/ownership.md`）。接口和表自动注册，不用改 `main.py` 或 `models/__init__.py`。
- 表结构由 Alembic 迁移管理（`backend/migrations/`），启动时不建表，只检查数据库是否已迁移到最新，不是就拒绝启动。**改了 `app/models/` 必须在同一个 PR 里带迁移**，否则 `tests/test_migrations.py` 失败：

  ```bash
  cd backend
  python -m alembic revision --autogenerate -m "ticket add remark"   # 英文短描述，会成为文件名
  # 打开 migrations/versions/ 下新生成的文件检查一遍：自动生成认不出改名（会变成删列再加列，数据会丢），要手改；
  # 给已有数据的表加非空列要写 server_default
  python -m alembic upgrade head
  python -m pytest -q
  ```

  - 已合并到 `main` 的迁移文件不再改，要改就再加一个新迁移。
  - 两人各加了迁移、先后合并时会出现两个 head，CI 的「迁移只能有一个 head」和测试都会失败。后合并的人先合并最新 `main`，把自己迁移文件里的 `down_revision` 改成对方那个迁移的编号，再 `upgrade head`。
  - 本地 SQLite 和服务器 PostgreSQL 用同一套迁移；CI 会在 PostgreSQL 上再跑一遍迁移。
- 权限用 `deps.require(*roles)` 声明，不在接口里手写角色判断。
- 时间：库里存不带时区的 UTC（`timeutil.utcnow()`），输出用 `timeutil.iso()`。「今天」、按天统计一律按北京时间：`timeutil.cn_today()`、`cn_date()`、`cn_day_start()`，不用 `date.today()` / `datetime.now()`（服务器是 UTC，北京时间 0–8 点会算成前一天；ruff 的 DTZ 规则会拦）。
- 出错就让错误暴露：返回明确的 HTTP 错误码和中文提示，不用 `try/except` 吞掉异常让它"看起来正常"。
- 新接口、规则变更要带测试（`backend/tests/`），按领域分文件（如 `test_tickets.py`），避免两人改同一个文件。
- 格式与检查用 ruff（配置在 `backend/pyproject.toml`），不手调格式。提 PR 前：

  ```bash
  cd backend
  ruff check --fix . && ruff format .   # 自动修
  python -m pytest -q
  ```

## 6. 前端约定（`web/`）

- React + TypeScript + Vite；`npm run build` 会先跑 `tsc --noEmit`，类型错误不能合并。
- 接口请求统一用 `src/api/client.ts` 的 `api()`，接口返回的类型写在 `src/api/<功能>.ts`；轮询或请求失败要在界面上显示出来，不静默吞掉。
- 改了页面就在 PR 里贴截图。
- 格式与检查用 Biome（配置在 `web/admin/biome.json`），不手调格式。确需忽略某条规则时写 `// biome-ignore 规则名: 原因`，原因要写清楚。提 PR 前：

  ```bash
  cd web/admin
  npm run fix     # 自动修格式、import 顺序
  npm run lint    # 与 CI 相同的检查
  npm run build
  ```

## 7. 换行与编辑器

仓库一律 LF、UTF-8（`.gitattributes`、`.editorconfig` 已配置）。VS Code 装 Ruff 和 Biome 插件并开启保存时格式化，基本就不会被 CI 拦。

## 8. 不进仓库的东西

密钥、服务器密码、`.env`、含居民个人信息的原始名单与导出文件（`.gitignore` 已排除 `.env`、`.env.*`、`*.db`、`backend/data/` 等）。环境地址写进 `docs/environments.md`，但不写密码。

密钥只放环境变量（本机用户环境变量或服务器 `.env`），代码统一在 `backend/app/config.py` 用 `os.getenv` 读取；测试里用假密钥和 `httpx.MockTransport`，CI 不需要任何真密钥。CI 的 `secret-scan` 会扫全部提交历史。密钥清单、保管人和泄露后的处理见 `docs/environments.md`「密钥管理」（A1-28）。

`DEV_MODE=1`（自动灌演示数据）只用于本地和测试服务器，其他环境一律为 0。
