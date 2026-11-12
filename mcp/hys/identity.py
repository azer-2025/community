"""调用身份：网关放进 MCP 请求的 `_meta`，工具从上下文取（CLAUDE.md 第 4 节、docs/architecture.md「身份只信网关」）。

身份不出现在工具参数里，模型看不到也改不了；网关做身份注入（A2-17～A2-19）时用 `Identity.to_meta()` 生成，
契约测试用同一个函数模拟网关，两边不会各写一套。

工具里这样取：

    @server.tool(title="我的工单", annotations=READ_ONLY)
    async def my_tickets(ctx: Context) -> dict:
        who = current_identity(ctx)      # 没经网关、没带身份时直接报错，不会按空身份查数据
        ...

`ctx: Context` 参数由 SDK 自动传入，不会出现在工具的参数表里。
"""

from dataclasses import asdict, dataclass, fields
from typing import Any

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError

META_KEY = "hys/identity"


class MissingIdentity(ToolError):
    """调用上下文里没有身份：工具只能经网关调用。

    继承 ToolError：SDK 会把原因带给调用方；普通异常的原因只留在服务端日志里，调用方只看到「Error executing tool」。
    """


@dataclass(frozen=True)
class Identity:
    agent: str  # 哪个智能体在调（AgentClient 的名字）
    trace_id: str  # 调用链编号：一句话触发的所有调用共用，审计日志按它串起来
    user_id: int | None = None  # 居民编号；没有居民的调用（如网格员的智能体）为空
    household_id: int | None = None  # 居民当前房屋
    merchant_user_id: int | None = None  # 商户账号：商户端 AI 店长对话时有（D-216），居民对话时为空

    def to_meta(self) -> dict[str, Any]:
        return {META_KEY: asdict(self)}


def current_identity(ctx: Context) -> Identity:
    raw = (ctx.request_context.meta or {}).get(META_KEY)
    if not isinstance(raw, dict):
        raise MissingIdentity("调用上下文里没有身份：业务工具只能经网关调用")
    names = {f.name for f in fields(Identity)}
    unknown = raw.keys() - names
    if unknown:
        raise MissingIdentity(f"身份里有不认识的字段：{sorted(unknown)}")
    return Identity(**raw)
