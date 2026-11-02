# MCP 网关与业务 MCP 服务

计划目录（网关由 A 负责；各业务 MCP 归对应功能的负责人，见 `docs/mcp-tools.md`）：

```
mcp/
  gateway/        # W2：服务注册、智能体令牌鉴权、身份注入、审计日志、计量
  hys-identity/   # W2：身份与授权
  hys-ticket/     # W2 模拟版 → W3 正式版
  hys-dispatch/   # W4
  hys-notify/     # W4
  hys-eldercare/  # W5
  hys-handoff/    # W6（B）
  hys-knowledge/  # W5：FAQ、通知与活动（B）
```

- 工具定义以 `docs/mcp-tools.md` 为准，先改文档再写代码。
- 每个服务带契约测试：每个工具一组输入输出用例，提交时自动跑。
- 业务 MCP 只调用 `backend` 的接口，不直接连数据库。
- 网关的注册表、令牌、审计日志表已在 `backend/app/models.py`（`McpService`、`AgentClient`、`AuditLog`），管理后台「审计与计量」页读的就是这几张表。
