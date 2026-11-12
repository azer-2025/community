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
  hys_identity/         # 8203；身份与授权 get_current_resident、list_my_houses（A3-17～A3-19，D-128）
  hys_ticket/           # 8202；W2 建单 create_ticket（A2-23～A2-25），查进度、取消、催单、评价归 B
  hys_album/            # 8231；AI 相册 search_photos（A4-35，D-120）
  hys_policy/           # 8212；W3 惠民政策 search_policy、match_policy（B3-47，B）
  hys_notify/           # W4
  hys_eldercare/        # W5
  hys_handoff/          # W6（B）
  hys_shop/             # 8205；W4 AI 店长：经营报告、今天的订单、爆品滞销、补货、排班（B4-50，D-216，B）
  hys_knowledge/        # W5：FAQ、通知与活动（B）
  hys_health/           # 8214；AI 问诊：list_depts、doctor_schedule（查科室、查排班，A3-49，D-125）
  hys_medication/       # 8213；W4 用药提醒：list_medications、today_doses、add_medication（只记草稿，A4-39，D-121）
  hys_life/             # 8216；生活服务：查服务、比价、预约草稿（B3-42，D-230）
  hys_bills/            # 8217；物业缴费：query_bills 查本户账单，只查不付（A3-55，D-137）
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

python -m hello.server            # hello 样例 http://127.0.0.1:8201/mcp
python -m hello.client            # 另开窗口：直连 hello（不经网关），列出工具，echo、now 各调一次
python -m hys_ticket.server       # 工单服务 http://127.0.0.1:8202/mcp（要连着中台）
python -m gateway.server          # 网关       http://127.0.0.1:8200/mcp ，健康检查 http://127.0.0.1:8200/health
                                  #            下游服务从中台的服务注册表读（A2-15），见下面「网关要连着中台」

python -m pip install -r ..\backend\requirements.txt   # 契约测试会在进程内起中台、连测试库
ruff check --fix . ; ruff format . ; python -m pytest -q    # 提 PR 前，和 CI 的 mcp-test 一样
```

监听地址默认 `127.0.0.1`，放进容器时设 `MCP_HOST=0.0.0.0`；端口用 `GATEWAY_PORT`、`HELLO_PORT` 改。传输方式统一 Streamable HTTP，端点 `/mcp`（D-012）。

### 网关要连着中台

网关的服务注册表、令牌校验、居民身份解析、幂等键、审计日志都走中台的内部接口（A2-11～A2-21），所以先按根目录 `README.md` 把中台起来（默认 `http://127.0.0.1:8100`，网关用 `BACKEND_URL` 改），再起网关；网关和中台要配同一个 `SERVICE_TOKEN`，本地都用默认值就不用设。

**服务要先登记**：网关只转发中台 `McpService` 注册表里启用的服务、登记过的工具。新建的本地库里已经有 hello（演示数据）；之前建的库、自己新写的服务用命令登记（会连服务读工具清单）：

```powershell
cd backend
python -m app.agent.register hello http://127.0.0.1:8201/mcp     # 服务名、地址；已登记的会重读工具、更新地址
```

**调网关要带智能体令牌**（`Authorization: Bearer <令牌>`），没有、不对、已停用都返回 401，并记一条审计。本地联调签一个：

```powershell
python -m app.agent.token 测试助手 hello      # 智能体名称、可调用的服务（逗号分隔，和注册表里的服务名一致）
$env:MCP_GATEWAY_TOKEN = "<上面打印的令牌>"     # 运行时用它连网关；python -m app.agent.chat hello-test 就能经网关调 echo、now
```

令牌只打印这一次，库里只存哈希。管理后台「审计与计量 → 智能体令牌」也能签发、停用；每次调用（包括被拒的）在「审计日志」里查，参数里的手机号、身份证号是脱敏后的。

### 网关替工具做了什么（工具里不用再做）

- **身份**（A2-17～A2-19）：居民对话时运行时带上居民会话令牌（请求头 `X-Resident-Token`），网关从它解析居民和房屋，连同智能体、调用链编号注入工具上下文，工具用 `current_identity(ctx)` 取。参数里的 `user_id`、`resident_id`、`household_id`、`agent`、`trace_id` 一律丢掉，智能体看到的工具参数表里也去掉了，所以**工具参数不要用这几个名字**；调用方自己往 `_meta` 里放的身份也不认。要试身份注入，调 hello 的 `whoami`，或 `python -m app.agent.chat <智能体> --resident <居民编号>`。
- **限流**（A2-20）：每个智能体每分钟最多 `GATEWAY_RATE_LIMIT` 次工具调用（默认 60），超了返回 `rate_limited`。
- **幂等**（A2-21）：写、交易类工具没带 `idempotency_key` 直接返回 `idempotency_key_required`；同一个智能体、同一位居民、同一个工具、同一个键，成功过一次后再调直接返回第一次的结果，不再调工具；失败的不存，改好参数后同一个键还能再调。键保留 `IDEMPOTENCY_TTL_HOURS` 小时（默认 24）。工具自己不用再查重，但参数表里要声明 `idempotency_key`（文档比对会查）。
- **拒绝也按统一格式**：网关拒绝时返回 `{"ok": false, "error": {"code": ..., "message": ...}}`，错误码 `tool_not_found`、`forbidden`、`rate_limited`、`idempotency_key_required`、`in_progress`。

## 约定

- 工具定义以 `docs/mcp-tools/<服务>.md` 为准，先改文档再写代码；服务写好后 `tests/test_tools_doc.py` 会逐个工具比对工具名、参数名和必填 / 可选（A1-39）。
- 每个服务带契约测试：每个工具一组输入输出用例，提交时自动跑。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库；调的是中台的内部接口 `/api/internal/<域>/...`，只认服务令牌（D-110）。`hys.backend.client()` 每个请求都带环境变量 `SERVICE_TOKEN`，和中台配同一个值，本地开发两边都用默认值，不用设。
- 网关的注册表、令牌、审计日志表已在 `backend/app/models/audit.py`（`McpService`、`AgentClient`、`AuditLog`），管理后台「审计与计量」页读的就是这几张表。
- 审计日志由网关写，工具自己不另记（CLAUDE.md 第 4 节）。网关只给智能体看、只转发令牌「可调用的服务」里、注册表登记过的工具，所以新服务上线后要登记，并给用它的智能体令牌加上这个服务名。

## 新建一个业务 MCP（照着做，A2-10）

以「hys-parcels 快递」为例，换成自己的服务名。服务名 `hys-<服务>`，目录 `mcp/hys_<服务>/`（下划线），文档 `docs/mcp-tools/<服务>.md`，三者一一对应。

1. **先定工具，再写代码**：照 `docs/mcp-tools/README.md` 的格式新建 `docs/mcp-tools/parcels.md`（工具名、参数、返回、风险），在 `docs/decisions/` 记一条决策，放进同一个 PR 让对方审。工具名在全部服务里唯一。
2. **中台给 MCP 的接口**：写在自己域的 `backend/app/routers/parcels.py` 的 `internal`（`internal = APIRouter(prefix="/parcels")`），自动挂到 `/api/internal/parcels/...`，只认服务令牌（D-110）；居民编号等身份由 MCP 从上下文取了传进来，接口里按它查，测试放 `backend/tests/test_parcels.py`。
3. **建目录**：

   ```
   mcp/hys_parcels/
     __init__.py           # 一行说明即可
     server.py             # 服务和工具，变量名必须叫 server（tests/test_tools_doc.py 按它找）
     tests/__init__.py
     tests/test_parcels.py # 契约测试
   ```

4. **写 `server.py`**（照抄改名）：

   ```python
   """hys-parcels 快递：家庭管家查快递（docs/mcp-tools/parcels.md）。

   启动：cd mcp && python -m hys_parcels.server    → http://127.0.0.1:8210/mcp
   """

   import os
   from typing import Annotated, Any

   from mcp.server.mcpserver import Context, MCPServer
   from mcp.types import ToolAnnotations
   from pydantic import Field

   from hys import backend
   from hys.identity import current_identity
   from hys.result import error, ok

   server = MCPServer("hys-parcels", instructions="快递：查居民名下待取的快递。")
   READ_ONLY = ToolAnnotations(read_only_hint=True)  # 读类工具标上；交易类写 meta={"risk": "trade"}；都不标算「写」


   @server.tool(title="查快递", annotations=READ_ONLY)
   async def list_parcels(
       ctx: Context, status: Annotated[str, Field(description="状态：待取 / 已取")] = "待取"
   ) -> dict[str, Any]:
       """查当前居民的快递。"""
       who = current_identity(ctx)  # 网关注入的身份，不接受模型传的用户编号
       async with backend.client() as http:  # 自动带服务令牌
           r = await http.get("/api/internal/parcels", params={"resident_id": who.user_id, "status": status})
       if r.status_code == 404:
           return error("not_found", "没有查到您的快递")
       r.raise_for_status()  # 其他错误照实抛出，网关记进审计
       return ok(r.json())


   if __name__ == "__main__":
       server.run(
           "streamable-http",
           host=os.environ.get("MCP_HOST", "127.0.0.1"),
           port=int(os.environ.get("PARCELS_PORT", "8210")),
       )
   ```

   - 每个工具写中文 `title` 和一句 docstring，参数用 `Annotated[..., Field(description=...)]` 写中文说明：管理后台的工具清单、智能体看到的工具说明都来自这里。
   - 写和交易类工具带必填参数 `idempotency_key`，同一个键重复调用返回第一次的结果——这件事网关做（A2-21），工具里不用再查重。
   - 参数名不要用 `user_id`、`resident_id`、`household_id`、`agent`、`trace_id`：网关会把它们丢掉（A2-19），身份一律从 `current_identity(ctx)` 取。
   - 端口从 8203 起选一个没被占用的（8202 是 hys-ticket），写进上面「计划目录」该服务那一行的注释。

5. **契约测试**：照下一节「契约测试」写，每个工具至少一条成功、一条业务失败；`python -m pytest -q` 会同时把服务和 `docs/mcp-tools/parcels.md` 逐个工具比对。
6. **本地跑通**：

   ```powershell
   cd mcp
   python -m hys_parcels.server                                                      # 起服务
   cd ..\backend
   python -m app.agent.register hys-parcels http://127.0.0.1:8210/mcp --title 快递   # 登记进注册表，网关不用重启
   python -m app.agent.token 快递测试 hello,hys-parcels                               # 签一个能调它的令牌，设成 MCP_GATEWAY_TOKEN
   ```

   在智能体的 `agent.toml` 的 `tools` 里加上工具名，用 `python -m app.agent.chat <智能体> --tools` 确认能看到，再 `python -m app.agent.chat <智能体> --resident 1` 以 1 号居民对话试一次；管理后台「审计日志」里应该有这次调用。
7. **服务加了工具**：重跑一次第 6 步的 `register`（或在管理后台「MCP 服务」点「刷新工具」），网关才会转发新工具。
8. **提 PR 前**：`ruff check --fix . ; ruff format . ; python -m pytest -q`（mcp/ 和 backend/ 各跑一遍）。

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
- 幂等、限流是网关做的，要测就经网关调：`hys.testing.serve()` 在线程里真起服务和网关，`connect()` 像智能体运行时一样带令牌连网关，例子见 `hys_ticket/tests/test_ticket.py` 的 `test_same_key_creates_one_ticket`。
- 完整示例见 `hys/tests/test_contract.py`。
