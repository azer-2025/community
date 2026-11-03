# MCP 网关与业务 MCP 服务

计划目录（网关由 A 负责；各业务 MCP 归对应功能的负责人，见 `docs/mcp-tools/<服务>.md`）：

```
mcp/
  requirements.txt      # 所有 MCP 服务共用：mcp==2.3.0（D-012）；和 backend 分开装，MCP 服务是独立进程。只写 ASCII，中文 Windows 上 pip 按 GBK 读
  pyproject.toml        # ruff、pytest 配置
  gateway/              # 网关：W1 健康检查 + 按工具名转发；W2 注册表、智能体令牌鉴权、身份注入、审计日志、计量
  hello/                # 样例：echo、now 两个工具，联调用
  hys_identity/         # W2：身份与授权
  hys_ticket/           # W2 模拟版 → W3 正式版
  hys_dispatch/         # W4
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

ruff check --fix . ; ruff format . ; python -m pytest -q    # 提 PR 前，和 CI 的 mcp-test 一样
```

监听地址默认 `127.0.0.1`，放进容器时设 `MCP_HOST=0.0.0.0`；端口用 `GATEWAY_PORT`、`HELLO_PORT` 改。传输方式统一 Streamable HTTP，端点 `/mcp`（D-012）。

## 约定

- 工具定义以 `docs/mcp-tools/<服务>.md` 为准，先改文档再写代码；服务写好后 `tests/test_tools_doc.py` 会逐个工具比对工具名、参数名和必填 / 可选（A1-39）。
- 每个服务带契约测试：每个工具一组输入输出用例，提交时自动跑。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库。
- 网关的注册表、令牌、审计日志表已在 `backend/app/models/audit.py`（`McpService`、`AgentClient`、`AuditLog`），管理后台「审计与计量」页读的就是这几张表。
