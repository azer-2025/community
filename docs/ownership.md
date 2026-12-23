# 文件归属

两人按功能分工（`CLAUDE.md` 第 1 节）。这张表回答两个问题：**改某个文件之前，它归谁；加一个新功能，文件放哪**。目标是两人在不同功能上同时开工，不改同一个文件。

## 1. 目录约定：一个功能域一个文件

后端一个功能域在下面几个包里各有一个**同名**文件，没有的就不建。新增功能域只加文件，不改任何汇总文件：数据表、接口、演示数据都由包自动加载（`backend/app/autoload.py`）。

| 内容 | 位置 | 加载方式 |
|---|---|---|
| 数据表 | `backend/app/models/<域>.py` | 导入 `app.models` 时自动注册全部表 |
| 接口 | `backend/app/routers/<域>.py`（模块里的 `router`；给 MCP 调的内部接口放同一文件的 `internal`） | `main.py` 自动挂载，`internal` 挂到 `/api/internal` 下、只认服务令牌（D-110）；开发模拟接口标 `DEV_ONLY = True` |
| 业务规则 | `backend/app/rules/<域>.py` + `docs/rules/<域>.md` + `backend/tests/test_rules_<域>.py` | 三者一一对应，`test_rules_pairing.py` 检查 |
| 跨接口复用的业务逻辑 | `backend/app/services/<域>.py` | 直接导入 |
| 模型 → 接口 JSON | `backend/app/serial/<域>.py` | 直接导入 |
| 演示数据 | `backend/app/seed/<域>.py`（`REQUIRES` + `seed(db, rng, now)`） | 按依赖自动排序执行，每个域独立随机种子 |
| 测试 | `backend/tests/test_<域>*.py` | — |
| 迁移 | `backend/migrations/versions/` | 各写各的；后合并的人把 `down_revision` 改成最新（`CLAUDE.md` 第 5 节） |
| MCP 服务 | `mcp/hys_<服务>/` | 网关注册表 |
| MCP 工具文档 | `docs/mcp-tools/<服务>.md` | `mcp/tests/test_tools_doc.py` 逐文件与 `mcp/hys_<服务>/` 比对 |
| 决策记录 | `docs/decisions/D-编号-英文短名.md`，A 用 D-100～D-199、B 用 D-200～D-299 | `backend/tests/test_decisions.py` 检查编号 |
| 部署配置 | `deploy/compose/<服务>.yml`（需要单独起容器的服务才有） | 在 `docker-compose.yml` 的 `include` 里加一行 |
| CI | 各端一个 `.github/workflows/ci-<端>.yml`，按路径触发 | 新端的 workflow 由 A 加 |
| 智能体 | `agents/<智能体>/` | — |

引用一律从具体文件导入，如 `from app.models.tickets import Ticket`、`from app.rules.tickets import URGENCY_LIMIT`。包内以下划线开头的文件（如 `seed/_common.py`）是包内工具，不算功能域。

## 2. 现有后端功能域

| 域 | 功能（负责） | models | rules | services | serial | seed | routers |
|---|---|---|---|---|---|---|---|
| `staff` | 后台账号与权限（B）；登录令牌的签发与校验（`security.py`、`deps.py`）归 A | ✓ | ✓ | ✓ | | ✓ | `auth.py`、`staff.py` |
| `grid` | 网格走访（B） | ✓ | | | ✓ | ✓ | ✓ |
| `houses` | 房屋与居民档案（B） | ✓ | | | ✓ | ✓ | ✓ |
| `workers` | 师傅端（B）；排班与在岗规则归自动派单（A） | ✓ | | | ✓ | ✓ | ✓ |
| `tickets` | 建单、候选师傅与派单归报修建单 / 自动派单（A）；列表、详情、状态变更、看板归工单进度与催单（B） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `notices` | 通知与活动（B） | ✓ | | | ✓ | ✓ | ✓ |
| `elders` | 老人档案与授权（B）；报平安判断归未报平安（A） | ✓ | | | ✓ | ✓ | ✓ |
| `alerts` | 值班告警处置（B）；呼救落库归呼救链路（A） | ✓ | `eldercare.py` | ✓ | ✓ | ✓ | ✓ |
| `handoffs` | 人工转接与坐席（B） | ✓ | | | ✓ | ✓ | ✓ |
| `audit` | 审计与计量（A） | ✓ | | | | ✓ | ✓ |
| `export` | 数据导出（B） | ✓ | | | | | ✓ |
| `dashboard` | 概览看板（B） | | | | | | ✓ |
| `knowledge` | 知识库（A） | ✓ | | | | | 检索在 `app/agent/knowledge.py` |
| `ai` | 多模态模型调用记录（A） | ✓ | | | | | 调用在 `app/ai/`（看图、生图、语音识别） |
| `album` | AI 相册（A） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `household` | 同户成员（A，D-109）：按住户组算谁和谁是一家，按同户共享的服务都用它 | | | ✓ | | | |
| `enterprise` | 企业端（A，D-106）：企业、部门、成员；手机号验证码登录与选企业、`me`、成员与部门管理；企业端令牌（`security.py`、`deps.current_member`、`deps.require_enterprise`） | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `phone_code` | 手机号验证码（A，D-114）：获取、限频、校验，按用途分开；企业端登录先用，居民绑定、商户端登录按用途加 | ✓ | ✓ | ✓ | | | |
| `enterprise_kb` | 企业知识库（A）：文档上传、可见部门与角色、解析成文字；分段入库、按权限检索、问答（A3） | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `office` | AI 办公助手（A）：会议录音上传、转码、转写 | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `medication` | AI 用药提醒（A，D-108、D-121）：本人同意、拍药盒识别、确认后建药和提醒计划、服药记录、到点提醒与外呼、漏吃告诉家属、续药 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `storage` | 对象存储（A）：上传记录、前端直传、大文件分片上传 | ✓ | | ✓ | ✓ | | ✓（演示页 `storage_demo.py`）；读写和桶定义在 `app/storage/`，一个服务一个桶 `app/storage/buckets/<域>.py`，各服务负责人加自己的文件 |
| `meta` | 字典接口：把规则给前端（A） | | | | | | ✓ |
| `dev` | 开发模拟接口（A） | | | | | | ✓（`dev.py`；以居民身份打开居民端 `dev_resident.py`） |

一个域有两位负责人时（如 `tickets`），按上表的分工改各自那部分函数；要改对方那部分，先跟对方说或提 Issue。

## 3. 其他已有目录

| 目录 / 文件 | 功能（负责） |
|---|---|
| `backend/app/agent/` | 智能体运行时、知识库检索（A） |
| `backend/app/storage/` | 对象存储读写、文件类型、命令行（A）；`buckets/<域>.py` 归该服务负责人 |
| `backend/app/docparse.py` | 文档抽文字：PDF、Word、Excel、txt → 带标题层级的纯文字（A，A2-44）；企业知识库先用，别的服务要读文档也用它 |
| `mcp/gateway/`、`mcp/hello/` | MCP 网关（A） |
| `mcp/hys/`、`mcp/conftest.py` | 契约测试框架与各业务 MCP 共用的身份、返回格式、调中台（A）；改了影响所有业务 MCP，PR 里写明 |
| `agents/property-service/`、`agents/knowledge/`、`agents/evals/` | 物业客服智能体、FAQ、评测集（B） |
| `agents/hello-test/` | 运行时测试智能体（A） |
| `agents/repair/`、`agents/evals/repair.toml` | 报修助手与报修评测集（A，报修建单） |
| `agents/evals/medication/` | 药盒识别评测集：20 张照片和标准答案（A，A2-52），报告在 `agents/evals/reports/medication-boxes.md` |
| `agents/medication/`、`agents/evals/medication/interactions.toml` | 配伍知识与检索评测问句（A，A3-38），报告在 `agents/evals/reports/medication-interactions.md` |
| `agents/album/`、`agents/evals/album/` | AI 相册修复、上色样例照片与智能搜索评测句（A，A4-31、A4-32、A4-34，D-120） |
| `agents/medication/agent.toml`、`prompt.md`，`agents/evals/medication.toml`、`agents/evals/medication/dialog.toml` | 用药助手与对话评测集（A，A5-39，D-121），脚本 `backend/app/agent/medication_dialog.py` |
| `web/admin/src/shell/Login.tsx`、`pages/Staff/`、`session.tsx` | 后台账号与权限（B） |
| `web/admin/src/pages/Houses/` | 房屋与居民档案（B） |
| `web/admin/src/pages/Tickets/` | 工单看板（B） |
| `web/admin/src/pages/Workers/` | 师傅（B） |
| `web/admin/src/pages/Elders/` | 老人档案（B） |
| `web/admin/src/pages/Alerts/`、`beep.ts` | 值班告警（B） |
| `web/admin/src/pages/Notices/` | 通知与活动（B） |
| `web/admin/src/pages/Handoffs/` | 人工坐席（B） |
| `web/admin/src/pages/Dashboard/`、`pages/Export/` | 看板与导出（B） |
| `web/admin/src/pages/Platform/` | 审计与计量（A） |
| `web/enterprise/` | 企业端（A，A2-37）：壳子（登录、外壳、服务注册 `services.ts`）、`services/members/` 成员与部门、`services/kb/` 企业知识库、`services/office/` 办公助手；`services/policy-apply/` 归 B。目录见 `web/enterprise/README.md` |

## 4. 一期新增服务的目录（待建）

按 #55 的分工。表里的 `<域>` 在后端各包里用同一个名字；居民端、企业端页面放在各自的 `services/<域>/` 下，由 `manifest.ts` 自动出入口（B1-27 起建）。

| 服务 | 负责 | 后端域 | MCP | 页面 | 智能体 |
|---|---|---|---|---|---|
| 居民身份与绑定 | A | `resident`（台账仍是 B 的 `houses`） | `mcp/hys_identity/`（8203） | 居民端 `services/bind/`（D-128） | — |
| AI 相册 | A | `album` | `mcp/hys_album/` | 居民端 `services/album/` | — |
| AI 问诊 | A | `health` | `mcp/hys_health/`（8214，查科室、查排班，D-125） | 居民端 `services/health/`；后台 `pages/HealthDesk/`（卫生服务中心预约工作台）、`pages/HealthFamily/`（家庭医生看授权摘要）（D-122） | `agents/health/`（导诊、摘要提示词和导诊知识 `guide.toml`，不是对话智能体）；评测 `agents/evals/health/` |
| 用药提醒 | A | `medication` | `mcp/hys_medication/` | 居民端 `services/medication/` | `agents/medication/`（用药助手，A5-39） |
| 家庭安防 | A | `security_home` | `mcp/hys_security/` | 居民端 `services/security/` | — |
| 视频巡检 | A | `patrol` | — | 后台 `pages/Patrol/` | — |
| 跌倒识别、设备接入 | A | `devices` | 并入 `hys_eldercare` | 后台设备管理（B 的页面） | — |
| 银发守护 | A（报平安）、B（老人档案） | `eldercare` | `mcp/hys_eldercare/` | 居民端 `services/eldercare/`（D-200） | — |
| 物业缴费 | A | `bills` | `mcp/hys_bills/` | 居民端 `services/bills/` | — |
| 支付 | A | `payments` | — | — | — |
| 邻里社区（帖子、需求） | A | `community` | — | 居民端 `services/community/`，演示页「社区」 | — |
| 接单赚钱（社区手艺人主页、审核、推荐置顶，D-140；域名沿用 D-124 的 opc） | A | `opc` | — | 居民端 `services/community/`（「找人帮忙」「接单赚钱」两栏、`opc/` 下各页），后台 `pages/Opc/`（接单手艺人） | — |
| 附近商圈 | A | `nearby` | — | 居民端 `services/community/`（附近一栏、店铺页） | — |
| 消息通知、定时任务（公共底座） | A | `notify`、`jobs` | — | 居民端「消息」接口 `/api/notify/inbox`、页面 `services/inbox/`（首页抽屉「通知」里显示未读条数，D-123）；后台接口 `/api/jobs`、`/api/notify/logs` | — |
| 企业端、企业知识库、办公助手 | A | `enterprise`、`enterprise_kb`、`office` | — | `web/enterprise/`（壳子与 `services/kb/`、`services/office/`） | — |
| 多模态模型、对象存储 | A | `backend/app/ai/`、`backend/app/storage/`（已建，`docs/storage.md`） | — | — | — |
| AI 绘画 | B | `drawing` | — | 居民端 `services/drawing/` | — |
| 生活助手、服务商端 | B | `life` | `mcp/hys_life/` | 居民端 `services/life/`、服务商端 | — |
| 惠民政策 | B | `policy` | `mcp/hys_policy/` | 居民端 `services/policy/`；后台 `pages/Policy/`（含链接巡检） | `agents/policy-helper/`（D-231） |
| 成长伙伴 | B | `study` | — | 居民端 `services/study/` | `agents/study-buddy/` |
| 商户端、AI 店长、营销内容 | B | `merchant`、`shop`、`marketing`、`shop_activity` | `mcp/hys_shop/` | `web/merchant/`、`web/merchant-admin/`、居民端 `services/shops/` | `agents/shop-manager/` |
| 政策申报 | B | `policy_apply` | — | 企业端 `services/policy-apply/` | — |
| 快递驿站 | B | `parcels` | `mcp/hys_parcels/` | 居民端 `services/parcels/` | — |
| 网格助手 | B | `grid` | — | 后台 `pages/Grid/` | `agents/grid-assistant/` |
| 家庭管家 | B | — | — | 居民端对话 | `agents/home-butler/`（`agent.toml` 只由 B 改，A 交付 MCP 后由 B 接入） |

## 5. 公共文件与唯一维护人

下面这些文件每个只有一个维护人。另一人需要改时先提 Issue，由维护人改；紧急修复可以自己改，但要在 PR 里写明，并请维护人审。

| 文件 | 维护人 |
|---|---|
| `CLAUDE.md`、`README.md`、`docs/ownership.md`、`docs/services.md`、`docs/architecture.md`、`docs/environments.md` | A |
| `.github/`（`workflows/`、PR 模板、CODEOWNERS）、`Dockerfile`、`docker-compose.yml`、`deploy/`（`deploy/compose/<服务>.yml` 归服务负责人，见第 1 节） | A |
| `backend/app/` 根目录的文件：`main.py`、`autoload.py`、`config.py`、`db.py`、`deps.py`、`security.py`、`schema.py`、`timeutil.py` | A |
| `backend/app/seed/__init__.py`、`seed/_common.py`、`backend/migrations/env.py`、`backend/tests/conftest.py`、`tests/rules_doc.py` | A |
| `web/admin/src/` 的公共部分：`App.tsx`、`main.tsx`、`nav.ts`、`session.tsx`、`shell/`、`api/client.ts`、`components/`、`styles/base.css`、`format.ts`。页面放 `pages/<功能>/`，路由和菜单自动汇总，见 `web/admin/README.md` | B |
| `web/resident/` 壳子（首页、路由、`manifest` 机制）、`web/merchant/` 壳子 | B |
| `web/resident/src/components/PhotoPicker.tsx`（拍照组件）、`web/resident/src/api/uploads.ts`（居民端核心上传，D-129） | A |
| `web/enterprise/` 壳子 | A |
| `docs/mcp-tools/README.md`（通用约定与文件格式）、`docs/decisions/README.md`（编号段与模板） | A |
