# D-110 中台内部接口用一个服务令牌保护，MCP 只调内部接口

- 日期：2026-11-05
- 决定：
  - 服务令牌：中台和 MCP 服务（网关、各业务 MCP）配同一个环境变量 `SERVICE_TOKEN`，请求头 `Authorization: Bearer <令牌>`。本地开发两边都用默认值 `dev-service-token`；服务器 `.env` 必须换成随机串，没设或还是默认值时部署脚本拒绝部署，`DEV_MODE=0` 时后端拒绝启动。
  - 内部接口：给 MCP 调的接口写在各域 `routers/<域>.py` 的 `internal`（`APIRouter(prefix="/<域>")`），`main.py` 统一挂到 `/api/internal` 下并加服务令牌校验，各接口不用自己写鉴权。没有令牌、令牌不对、拿后台账号的登录令牌来调，都返回 401；服务令牌也不能调后台接口。
  - 业务 MCP 用 `hys.backend.client()` 调中台，它自动带上服务令牌。居民身份怎么从 MCP 传到中台内部接口，在网关身份注入（A2-17～A2-19）时再定。
- 理由：内部接口返回的是居民数据，不能对公网裸露；测试服务器开着开发模式、8100 端口对公网，所以默认令牌在服务器上也不能用。校验挂在 `main.py` 统一加，比每个接口各写一遍可靠，`backend/tests/test_internal.py` 会把所有 `/api/internal/*` 接口逐个不带令牌调一遍。
  没选：每个 MCP 服务一个令牌、存库管理（现在调中台的只有自己部署的几个服务，一个令牌够用，管理后台也不用多一页；以后要区分是哪个服务在调再改）；复用后台账号登录令牌（会过期，而且权限按员工角色算，不适合服务）；只靠内网隔离不设令牌（测试服务器端口对公网）。
- 谁同意：A；待 B 确认（本 PR Approve 即同意）
- 关联：计划 Issue #8（A2-06、A2-07）；`backend/app/deps.py` 的 `service_caller`；`mcp/hys/backend.py`；`docs/environments.md`「密钥管理」
