"""hys-health 健康导诊：查本中心科室、医生排班和余号（docs/mcp-tools/health.md，D-102、D-125，A3-49）。

查的是卫生服务中心公开的出诊信息，不带居民身份。启动：cd mcp && python -m hys_health.server    → http://127.0.0.1:8214/mcp
"""

import os
from datetime import date
from typing import Annotated, Any

import httpx
from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.result import error, ok

server = MCPServer("hys-health", instructions="健康导诊：查社区卫生服务中心有哪些科室和医生、哪天出诊、还有没有号。")
READ_ONLY = ToolAnnotations(read_only_hint=True)


def failed(r: httpx.Response) -> dict[str, Any] | None:
    """中台的业务错误 → 统一的错误返回；别的错误照实抛出，网关记进审计。"""
    codes = {404: "not_found", 400: "invalid_argument", 422: "invalid_argument"}
    if r.status_code in codes:
        detail = r.json()["detail"]
        return error(codes[r.status_code], detail if isinstance(detail, str) else "参数不对，日期写成 YYYY-MM-DD")
    r.raise_for_status()
    return None


@server.tool(title="查科室和医生", annotations=READ_ONLY)
async def list_depts() -> dict[str, Any]:
    """查社区卫生服务中心有哪些科室，每个科室有哪些医生（职称、擅长、是不是家庭医生）。"""
    async with backend.client() as http:
        r = await http.get("/api/internal/health/depts")
    return failed(r) or ok(r.json())


@server.tool(title="查医生排班和余号", annotations=READ_ONLY)
async def doctor_schedule(
    dept: Annotated[str, Field(description="只看哪个科室，取 list_depts 返回的科室名；不填看全部")] = "",
    doctor_id: Annotated[int | None, Field(description="只看哪位医生，取 list_depts 返回的 doctors[].id")] = None,
    day: Annotated[date | None, Field(description="只看哪一天，北京日期 YYYY-MM-DD；不填看能约的全部日子")] = None,
) -> dict[str, Any]:
    """查今天起几天内每位医生哪天上午、下午出诊，还剩几个能约的号（left 是 0 就是约满了）。只查不约，预约由居民在页面上做。"""
    params: dict[str, Any] = {}
    if dept:
        params["dept"] = dept
    if doctor_id is not None:
        params["doctor_id"] = doctor_id
    if day is not None:
        params["day"] = day.isoformat()
    async with backend.client() as http:
        r = await http.get("/api/internal/health/schedule", params=params)
    return failed(r) or ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("HEALTH_PORT", "8214")),
    )
