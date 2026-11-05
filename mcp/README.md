# MCP 网关与业务 MCP 服务

计划目录（网关由 A 负责；各业务 MCP 归对应功能的负责人，见 `docs/mcp-tools/<服务>.md`）：

```
mcp/
  requirements.txt      # 所有 MCP 服务共用：mcp==2.3.0（D-012）；和 backend 分开装，MCP 服务是独立进程。只写 ASCII，中文 Windows 上 pip 按 GBK 读
  pyproject.toml        # ruff、pytest 配置
  gateway/              # 网关：W1 健康检查 + 按工具名转发；W2 注册表、智能体令牌鉴权、身份注入、审计日志、计量
  hello/                # 样例：echo、now 两个工具，联调用
  hys/                  # 各业务 MCP 共用：身份（identity）、返回格式（result）、调中台（backend）、契约测试工具（testing）
  conftest.py           # 契约测试夹具：测试库（backend）、测试库里的居民身份（resident）
  hys_identity/         # W2：身份与授权
  hys_ticket/           # W2 模拟版 → W3 正式版
  hys_notify/           # W4
  hys_eldercare/        # W5
  hys_handoff/          # W6（B）
  hys_knowledge/        # W5：FAQ、通知与活动（B）
```

每个服务是一个 Python 包（目录名用下划线，服务名仍叫 `hys-ticket` 这样），结构照 `hello/`：

```
hello/
  __init__.py
  server.py             # MCPServer + 工具；__main__ 里用 Streamable HTTP 启动
  tests/test_hello.py   # 契约测试：进程内连服务，列工具、调工具、断言返回
```

## 本地运行

```powershell
cd mcp
python -m venv .venv                 # 建议单独的虚拟环境（MCP 服务是独立进程）；backend 升到 fastapi 0.162 后，装在同一环境也可以（D-012）
.venv\Scripts\activate               # macOS / Linux：source .venv/bin/activate
python -m pip install -r requirements-dev.txt

python -m gateway.server          # 网关       http://127.0.0.1:8200/mcp ，健康检查 http://127.0.0.1:8200/health
                                  #            下游服务读 GATEWAY_SERVICES（默认 hello=http://127.0.0.1:8201/mcp）
python -m hello.server            # hello 样例 http://127.0.0.1:8201/mcp
python -m hello.client            # 另开窗口：列出 hello 的工具，echo、now 各调一次

python -m pip install -r ..\backend\requirements.txt   # 契约测试会在进程内起中台、连测试库
ruff check --fix . ; ruff format . ; python -m pytest -q    # 提 PR 前，和 CI 的 mcp-test 一样
```

监听地址默认 `127.0.0.1`，放进容器时设 `MCP_HOST=0.0.0.0`；端口用 `GATEWAY_PORT`、`HELLO_PORT` 改。传输方式统一 Streamable HTTP，端点 `/mcp`（D-012）。

## 约定

- 工具定义以 `docs/mcp-tools/<服务>.md` 为准，先改文档再写代码；服务写好后 `tests/test_tools_doc.py` 会逐个工具比对工具名、参数名和必填 / 可选（A1-39）。
- 每个服务带契约测试：每个工具一组输入输出用例，提交时自动跑。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库；调的是中台的内部接口 `/api/internal/<域>/...`，只认服务令牌（D-110）。`hys.backend.client()` 每个请求都带环境变量 `SERVICE_TOKEN`，和中台配同一个值，本地开发两边都用默认值，不用设。
- 网关的注册表、令牌、审计日志表已在 `backend/app/models/audit.py`（`McpService`、`AgentClient`、`AuditLog`），管理后台「审计与计量」页读的就是这几张表。

## 契约测试

每个工具一组「输入 → 输出」用例，放在 `hys_<服务>/tests/`，CI 的 mcp-test 自动跑。工具按下面写，测试就能像网关一样带身份调用、连测试库：

```python
# hys_ticket/server.py
from mcp.server.mcpserver import Context, MCPServer
from hys import backend
from hys.identity import current_identity
from hys.result import error, ok


@server.tool(title="查工单", annotations=READ_ONLY)
async def get_ticket(ticket_no: str, ctx: Context) -> dict:
    who = current_identity(ctx)  # 网关注入的身份；ctx 不会出现在工具参数里
    async with backend.client() as http:  # 只调中台接口，不连数据库
        r = await http.get(f"/api/internal/tickets/{ticket_no}")  # 中台 routers/tickets.py 的 internal
    if r.status_code == 404:
        return error("not_found", "没有找到这张工单")  # 业务失败返回 error，不抛异常
    return ok(r.json())
```

```python
# hys_ticket/tests/test_ticket.py
import pytest
from hys.testing import assert_error, assert_ok, call
from hys_ticket.server import server

pytestmark = pytest.mark.anyio


async def test_get_ticket_not_found(backend, resident):  # backend：测试库；resident：测试库里的一位居民
    assert_error(await call(server, "get_ticket", {"ticket_no": "T-none"}, identity=resident), "not_found")
```

- `backend` 夹具：临时 SQLite，和正式环境一样由迁移建表、灌演示数据；中台在进程内运行，`backend.client()` 的请求都打到它。`backend.db` 可以直接查库核对结果。
- `resident` 夹具：测试库里第一位居民的身份（`user_id`、`household_id`），格式和网关注入的一样（`hys.identity.Identity.to_meta()`，放在 MCP 请求的 `_meta["hys/identity"]`）。网关做身份注入（A2-17～A2-19）时用同一个函数。
- `call(..., identity=None)` 模拟没经网关的调用：`current_identity` 直接报错，不会按空身份查数据。
- `assert_ok` / `assert_error` 严格检查统一返回格式：工具抛异常、没有结构化返回、多字段少字段、错误码不是小写下划线、错误没写给居民看的话，都会失败并说明原因。
- 完整示例见 `hys/tests/test_contract.py`。
