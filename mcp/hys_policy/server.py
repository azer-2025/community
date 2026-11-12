"""hys-policy 惠民政策：查政策、按居民授权的信息比对能不能领（docs/mcp-tools/policy.md，B3-47，D-231）。

只查「上架」的居民政策。比对用的是居民在「惠民政策」里授权过的画像，结果只是参考，以窗口审核为准。

启动：cd mcp && python -m hys_policy.server    → http://127.0.0.1:8212/mcp
"""

import os
from typing import Annotated, Any

from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer("hys-policy", instructions="惠民政策：查居民能申请的补贴、优惠，按居民授权的信息比对能不能领。")

READ_ONLY = ToolAnnotations(read_only_hint=True)
TOPICS = "补贴、医保、社保、公积金、养老、残疾人、就业、教育、住房、其他"
NOT_BOUND = "要先绑定房屋，才能按您的情况比对政策"


@server.tool(title="查惠民政策", annotations=READ_ONLY)
async def search_policy(
    query: Annotated[str, Field(description="居民的问题或关键词，如「80岁老人津贴」「租房提取公积金」")],
    topic: Annotated[
        str | None,
        Field(
            description=f"只查这个主题：{TOPICS}。问具体某项政策（高龄津贴、失业保险金……）时不要传：政策归在哪个主题不好猜，传错了就查不到；只在居民泛泛地问「养老方面有什么政策」时传"
        ),
    ] = None,
) -> dict[str, Any]:
    """在社区整理的惠民政策库里查政策，最多返回 5 条：条件原文、补贴标准、材料、办理渠道、原文链接。没查到返回空列表。"""
    params = {"q": query}
    if topic:
        params["topic"] = topic
    async with backend.client() as http:
        r = await http.get("/api/internal/policy/search", params=params)
    if r.status_code in (400, 422):
        detail = r.json()["detail"]
        return error("invalid_argument", detail if isinstance(detail, str) else "问题不能为空，最多 200 个字")
    r.raise_for_status()
    return ok(r.json()["items"])


@server.tool(title="比对能不能领", annotations=READ_ONLY)
async def match_policy(
    ctx: Context,
    code: Annotated[str | None, Field(description="政策编号，如 R0001；不传就返回这位居民可能能领的全部政策")] = None,
) -> dict[str, Any]:
    """按居民在「惠民政策」里授权的信息逐条比对：符合 / 可能符合 / 缺信息 / 不符合 / 请自己确认，带理由和还缺哪些信息。"""
    who = current_identity(ctx)
    if who.user_id is None:
        return error("not_bound", NOT_BOUND)
    params: dict[str, Any] = {"resident_id": who.user_id}
    if code:
        params["code"] = code
    async with backend.client() as http:
        r = await http.get("/api/internal/policy/match", params=params)
    if r.status_code == 403:
        return error("not_bound", NOT_BOUND)
    if r.status_code == 404:
        return error("not_found", f"没有找到上架的政策 {code}，可以先用 search_policy 查一下")
    r.raise_for_status()
    return ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("POLICY_PORT", "8212")),
    )
