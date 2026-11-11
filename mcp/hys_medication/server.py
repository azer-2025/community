"""hys-medication 用药提醒：家庭管家查在吃的药、今天吃没吃，对话里加药只记草稿（docs/mcp-tools/medication.md，D-108、D-121）。

启动：cd mcp && python -m hys_medication.server    → http://127.0.0.1:8212/mcp
"""

import os
from typing import Annotated, Any

import httpx
from mcp.server.mcpserver import Context, MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from hys import backend
from hys.identity import current_identity
from hys.result import error, ok

server = MCPServer(
    "hys-medication", instructions="用药提醒：查在吃的药、今天吃没吃；加药只记草稿，本人在页面核对后才生效。"
)
READ_ONLY = ToolAnnotations(read_only_hint=True)

NOT_BOUND = "要先在居民端登录绑定，才能查用药"
PERSON = Annotated[
    int | None, Field(description="看哪位家人的：填 list_medications 返回的 people[].person_id；不填是自己")
]


def failed(r: httpx.Response) -> dict[str, Any] | None:
    """中台的业务错误 → 统一的错误返回；别的错误照实抛出，网关记进审计。"""
    codes = {404: "not_found", 403: "not_agreed", 400: "invalid_argument"}
    if r.status_code in codes:
        return error(codes[r.status_code], r.json()["detail"])
    r.raise_for_status()
    return None


def params(ctx: Context, person_id: int | None) -> dict[str, Any] | None:
    who = current_identity(ctx)
    if who.user_id is None:
        return None
    out: dict[str, Any] = {"resident_id": who.user_id}
    if person_id is not None:
        out["person_id"] = person_id
    return out


@server.tool(title="查在吃的药", annotations=READ_ONLY)
async def list_medications(ctx: Context, person_id: PERSON = None) -> dict[str, Any]:
    """查居民（或家人）在吃的药：药名、每次多少、一天几次、几点吃、什么时候吃、还能吃几天；也列出能看的家人。"""
    q = params(ctx, person_id)
    if q is None:
        return error("not_bound", NOT_BOUND)
    async with backend.client() as http:
        r = await http.get("/api/internal/medication/meds", params=q)
    return failed(r) or ok(r.json())


@server.tool(title="今天吃没吃药", annotations=READ_ONLY)
async def today_doses(ctx: Context, person_id: PERSON = None) -> dict[str, Any]:
    """查今天每个提醒时间的药吃没吃（pending 还没提醒、reminded 发过消息、called 打过电话、taken 已吃、missed 没吃）、最近连着几次没吃、快吃完要续的药。"""
    q = params(ctx, person_id)
    if q is None:
        return error("not_bound", NOT_BOUND)
    async with backend.client() as http:
        r = await http.get("/api/internal/medication/today", params=q)
    return failed(r) or ok(r.json())


@server.tool(title="记下要加的药")
async def add_medication(
    ctx: Context,
    name: Annotated[str, Field(description="药名，照居民说的或药盒上的写")],
    idempotency_key: Annotated[str, Field(description="幂等键：同一次加药重试时用同一个，换了药再加换一个")],
    dose: Annotated[float | None, Field(description="每次多少，如 1、0.5；居民没说就不填")] = None,
    dose_unit: Annotated[str, Field(description="用量单位：片、粒、袋、ml、滴、支、喷、贴、g、mg；没说就不填")] = "",
    times_per_day: Annotated[int | None, Field(description="一天几次（1～6）；没说就不填")] = None,
    timing: Annotated[
        str,
        Field(
            description="什么时候吃：before_meal 饭前、with_meal 随餐、after_meal 饭后、empty 空腹、bedtime 睡前，没说留空"
        ),
    ] = "",
    as_needed: Annotated[bool, Field(description="必要时才吃的（如硝酸甘油）填 true")] = False,
    note: Annotated[str, Field(description="居民的原话或补充说明")] = "",
    person_id: PERSON = None,
) -> dict[str, Any]:
    """把居民说要加的药记成草稿，返回一张服务卡：本人或家人在用药页对照药盒核对、点确认后才开始提醒。这一步不会设好提醒。"""
    q = params(ctx, person_id)
    if q is None:
        return error("not_bound", NOT_BOUND)
    body = {
        **q,
        "name": name,
        "dose": dose,
        "dose_unit": dose_unit,
        "times_per_day": times_per_day,
        "timing": timing,
        "as_needed": as_needed,
        "note": note,
    }
    async with backend.client() as http:
        r = await http.post("/api/internal/medication/drafts", json=body)
    return failed(r) or ok(r.json())


if __name__ == "__main__":
    server.run(
        "streamable-http",
        host=os.environ.get("MCP_HOST", "127.0.0.1"),
        port=int(os.environ.get("MEDICATION_PORT", "8212")),
    )
