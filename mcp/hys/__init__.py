"""各业务 MCP 服务（hys_<服务>/）共用的小工具（A，A2-02、A2-03）。

- `identity`：网关注入的身份怎么放进调用上下文、工具怎么取（居民身份不作为工具参数，CLAUDE.md 第 4 节）。
- `result`：统一返回格式 `ok(data)`、`error(code, message)`。
- `backend`：业务 MCP 调中台接口用的 HTTP 客户端（业务 MCP 不直接连数据库）。
- `testing`：契约测试用的连接与断言（测试库、身份注入的夹具在 `mcp/conftest.py`）。

本包没有 `server.py`，不是 MCP 服务，`tests/test_tools_doc.py` 不会把它当服务找文档。
"""
