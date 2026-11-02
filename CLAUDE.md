# CLAUDE.md · 汉阳澍数字社区编码规范

人和 AI 助手在这个仓库里改代码前都先读这一页。项目背景与运行方式见 `README.md`，计划与分工见计划表。

## 1. 目录约定（谁改、谁审）

每个目录只有一个负责人改，另一人审核；`.github/CODEOWNERS` 按下表自动指派审核人。

| 目录 / 文件 | 内容 | 负责 | 审核 |
|---|---|---|---|
| `backend/` | 中台接口（FastAPI）、数据表、业务规则常量 | A | B |
| `mcp/` | MCP 网关与各业务 MCP | A | B |
| `docker-compose.yml`、`Dockerfile`、`.github/` | 部署与 CI | A | B |
| `web/admin/` | 物业管理后台（React + Vite） | B | A |
| `web/resident/` | 居民端 H5 | B | A |
| `web/worker/` | 师傅端 H5 | B | A |
| `agents/` | 提示词、知识库、评测集 | B | A |
| `docs/mcp-tools.md` | MCP 工具清单 | A | B |
| `docs/rules.md` | 业务规则 | B | A |
| `docs/api-resident.md`、`docs/api-worker.md` | 居民端、师傅端接口约定 | A | B |
| `docs/runbook.md`、`docs/environments.md` | 部署、回滚、环境地址 | A | B |
| `docs/property-survey.md` 等对外资料 | 物业摸底、试点范围、协议、硬件选型 | B | A |
| `README.md`、`CLAUDE.md` | 仓库说明与本规范 | A | B |

- 不改对方目录。需要对方改的，提 GitHub Issue，打区域标签：`area:backend`、`area:mcp` 归 A；`area:web`、`area:agents`、`area:对外` 归 B。
- 紧急情况可以直接提 PR 改对方目录，但必须由目录负责人审核，并在 PR 里写明原因。
- 前端只通过 HTTP 接口拿数据，接口不够用就提 Issue 给 A，不在前端拼凑或绕过。

## 2. 分支、PR 与提交信息

- 不直接推送 `main`（仓库没开分支保护，靠约定），一律走 PR。个人分支命名 `a/任务`、`b/任务`，如 `a/ticket-mcp`、`b/resident-h5`。
- 一个任务一个 PR，标题写「任务编号 任务名」（如「W3-A07 工单 MCP 补全」）或「类型: 摘要」，CI 的 `pr-title` 会检查；按 PR 模板填写改了什么、怎么测的。
- 开工先拉取 `main`；提 PR 前先合并最新 `main`，冲突由提 PR 的人解决。
- CI（`backend-test`、`admin-build`、`pr-title`）有红叉不合并；对方 1 个工作日内审完。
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

- `docs/rules.md`：给人看的规则（B 负责，物业确认后改）；
- `backend/app/rules.py`：代码里用的常量（A 负责）——报修分类与技能 `CATEGORIES`、紧急度 `URGENCY`、处理时限 `URGENCY_LIMIT`、接单超时、工单状态流转、告警升级时间、角色 `ROLES` 等。

流程：B 改 `docs/rules.md` 提 PR → A 在同一个 PR 里同步 `rules.py`。`backend/tests/test_rules_doc.py` 会比对两边（分类、紧急度与时限、接单超时、工单状态、呼救升级时间、处置结果），不一致 CI 就失败；规则文档改了表格结构，测试也要跟着改。代码里不允许出现写死的时限、分类或角色名，一律引用 `rules.py`。

## 4. MCP 规范

- 工具定义以 `docs/mcp-tools.md` 为准：**先改文档、两人同意并记入决策记录，再写代码**。
- 居民身份不作为工具参数：网关把 `user_id`、`household_id`、`agent`、`trace_id` 注入调用上下文，工具只从上下文取，不接受模型传入的用户编号。
- 返回统一为 `{"ok": true, "data": ...}` 或 `{"ok": false, "error": {"code": "...", "message": "给居民看的一句话"}}`。
- 风险等级：读 / 写 / 交易。写和交易类工具必须支持幂等键（如 `idempotency_key`），网关做限流。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库。
- 每次调用由网关写审计日志（`backend/app/models.py` 的 `AuditLog`），工具自己不另记。
- 每个工具都要有契约测试（一组输入 → 输出用例），接进 CI。
- 时间一律 ISO 8601 带时区。

## 5. 后端约定（`backend/`）

- 接口按领域放在 `backend/app/routers/`，跨接口复用的业务逻辑放 `services.py`，表结构在 `models.py`。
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
- 接口请求统一走 `src/api.ts`；轮询或请求失败要在界面上显示出来，不静默吞掉。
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

密钥、服务器密码、`.env`、含居民个人信息的原始名单与导出文件（`.gitignore` 已排除 `.env`、`*.db`、`backend/data/` 等）。环境地址写进 `docs/environments.md`，但不写密码。

`DEV_MODE=1`（自动灌演示数据）只用于本地和测试服务器，其他环境一律为 0。
