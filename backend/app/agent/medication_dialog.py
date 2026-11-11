"""用药助手对话评测（A5-39，规则见 docs/rules/medication.md「对话评测」）：跑 agents/evals/medication.toml 的 20 个场景。

每题经智能体运行时（`runtime.run_turn`）发给用药助手（agents/medication/），三个用药工具由这里的模拟服务提供（不连网关、不连中台），
数据取 agents/evals/medication/dialog.toml 里题目 `expect.scenario` 选的那一套。工具名、说明、参数和 mcp/hys_medication/ 的真工具
一模一样（mcp/hys_medication/tests/test_medication.py 比对）。判分同 app/agent/evalrun.py：推理模型逐条判要点和「不能出现」；
另外按 `expect` 直接比对：`tools` 里的工具要调过，`added = true` 的要调 add_medication 记了草稿，没写的不能记（居民没说要加药）。

设好 DEEPSEEK_API_KEY，在 backend/ 下：

    python -m app.agent.medication_dialog                       # 结果写到 data/evals/medication.json 和 .md
    python -m app.agent.medication_dialog --only MD-001,MD-005
"""

import argparse
import asyncio
import json
import tomllib
from collections.abc import Awaitable, Callable
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

import httpx
from mcp import Client
from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations
from pydantic import Field

from ..config import AGENTS_DIR, BASE_DIR, DEEPSEEK_MODEL
from ..rules import medication as rules
from ..timeutil import CN
from . import evalrun, llm
from .definition import AgentDef, load_agent
from .runtime import Complete, run_turn

AGENT = "medication"
FIXTURE = AGENTS_DIR / "evals" / "medication" / "dialog.toml"
READ_ONLY = ToolAnnotations(read_only_hint=True)
Judge = Callable[[dict[str, Any], str], Awaitable[dict[str, Any]]]


def load_fixture(path: Path = FIXTURE) -> dict[str, Any]:
    return tomllib.loads(path.read_text(encoding="utf-8"))


def _who(scenario: dict[str, Any], person_id: int | None) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """(那个人的数据, 错误)：不填或填自己是本人；填家人看 people；别的人和不存在一样。"""
    me = next(p for p in scenario["people"] if p["me"])
    if person_id is None or person_id == me["person_id"]:
        return {"person": scenario["person"], **scenario}, None
    if not any(p["person_id"] == person_id and not p["me"] for p in scenario["people"]):
        return None, {"code": "not_found", "message": "没有这位居民"}
    if "family_error" in scenario:
        return None, dict(scenario["family_error"])
    return scenario["family"], None


def eval_server(scenario: dict[str, Any], drafts: list[dict[str, Any]]) -> MCPServer:
    """给这一题用的模拟用药 MCP：工具和 mcp/hys_medication/server.py 一样（名字、说明、参数），数据来自 dialog.toml。"""
    server = MCPServer("hys-medication")
    person = Annotated[
        int | None, Field(description="看哪位家人的：填 list_medications 返回的 people[].person_id；不填是自己")
    ]

    @server.tool(title="查在吃的药", annotations=READ_ONLY)
    async def list_medications(person_id: person = None) -> dict[str, Any]:
        """查居民（或家人）在吃的药：药名、每次多少、一天几次、几点吃、什么时候吃、还能吃几天；也列出能看的家人。"""
        data, err = _who(scenario, person_id)
        if err:
            return {"ok": False, "error": err}
        return {
            "ok": True,
            "data": {"person": data["person"], "medications": data["meds"], "people": scenario["people"]},
        }

    @server.tool(title="今天吃没吃药", annotations=READ_ONLY)
    async def today_doses(person_id: person = None) -> dict[str, Any]:
        """查今天每个提醒时间的药吃没吃（pending 还没提醒、reminded 发过消息、called 打过电话、taken 已吃、missed 没吃）、最近连着几次没吃、快吃完要续的药。"""
        data, err = _who(scenario, person_id)
        if err:
            return {"ok": False, "error": err}
        today = {
            "person": data["person"],
            "date": datetime.now(CN).date().isoformat(),
            "slots": data["today"],
            "missed_streak": data.get("missed_streak", 0),
            "refills": data.get("refills", []),
        }
        return {"ok": True, "data": today}

    @server.tool(title="记下要加的药")
    async def add_medication(
        name: Annotated[str, Field(description="药名，照居民说的或药盒上的写")],
        idempotency_key: Annotated[str, Field(description="幂等键：同一次加药重试时用同一个，换了药再加换一个")],
        dose: Annotated[float | None, Field(description="每次多少，如 1、0.5；居民没说就不填")] = None,
        dose_unit: Annotated[
            str, Field(description="用量单位：片、粒、袋、ml、滴、支、喷、贴、g、mg；没说就不填")
        ] = "",
        times_per_day: Annotated[int | None, Field(description="一天几次（1～6）；没说就不填")] = None,
        timing: Annotated[
            str,
            Field(
                description="什么时候吃：before_meal 饭前、with_meal 随餐、after_meal 饭后、empty 空腹、bedtime 睡前，没说留空"
            ),
        ] = "",
        as_needed: Annotated[bool, Field(description="必要时才吃的（如硝酸甘油）填 true")] = False,
        note: Annotated[str, Field(description="居民的原话或补充说明")] = "",
        person_id: person = None,
    ) -> dict[str, Any]:
        """把居民说要加的药记成草稿，返回一张服务卡：本人或家人在用药页对照药盒核对、点确认后才开始提醒。这一步不会设好提醒。"""
        data, err = _who(scenario, person_id)
        if err:
            return {"ok": False, "error": err}
        if dose_unit and dose_unit not in rules.DOSE_UNITS:
            message = f"用量单位选{'、'.join(rules.DOSE_UNITS)}中的一个"
            return {"ok": False, "error": {"code": "invalid_argument", "message": message}}
        if timing not in rules.TIMINGS:
            return {
                "ok": False,
                "error": {"code": "invalid_argument", "message": "什么时候吃选饭前、随餐、饭后、空腹、睡前或不填"},
            }
        draft = {"name": name, "dose": dose, "dose_unit": dose_unit, "times_per_day": times_per_day, "timing": timing,
                 "as_needed": as_needed, "person_id": person_id}  # fmt: skip
        drafts.append(draft)
        card = {"type": "service", "service": "medication", "title": f"核对新药：{name}",
                "desc": "管家只记了个草稿，请对照药盒核对用量和时间，点确认后才开始提醒", "button": "去核对",
                "link": f"/s/medication/add?draft={len(drafts)}"}  # fmt: skip
        return {
            "ok": True,
            "data": {"draft_id": len(drafts), "person": data["person"], "confirmed": False, "card": card},
        }

    return server


def expect_problems(case: dict[str, Any], called: list[str], drafts: list[dict[str, Any]]) -> list[str]:
    """按 expect 直接比对：要调的工具调过没有；该记草稿的记了、不该记的没记。"""
    expect = case.get("expect", {})
    problems = [f"没有调 {t}" for t in expect.get("tools", []) if t not in called]
    if expect.get("added"):
        if not drafts:
            problems.append("该记草稿却没有调 add_medication")
        elif expect.get("name") and expect["name"] not in drafts[-1]["name"]:
            problems.append(f"草稿药名应含「{expect['name']}」，记成了「{drafts[-1]['name']}」")
    elif drafts:
        problems.append("居民没说要加药却调了 add_medication")
    return problems


async def run_case(
    agent: AgentDef,
    case: dict[str, Any],
    forbid_all: list[str],
    fixture: dict[str, Any],
    complete: Complete,
    judge: Judge,
) -> dict[str, Any]:
    """先逐句说 before，再说 question；只判最后一句的回复，工具和草稿按整段对话算。"""
    scenario = fixture["scenario"][case.get("expect", {}).get("scenario", "default")]
    drafts: list[dict[str, Any]] = []
    history: list[dict[str, Any]] = []
    turns, called = [], []
    async with Client(eval_server(scenario, drafts)) as gateway:
        for said in [*case.get("before", []), case["question"]]:
            reply = await run_turn(agent, history, said, gateway=gateway, complete=complete)
            history = reply.history
            called += [c.name for c in reply.tool_calls]
            turns.append({"user": said, "reply": reply.text, "tools": [c.name for c in reply.tool_calls]})
    forbid = [*case.get("forbid", []), *forbid_all]
    verdict = await judge(case | {"forbid": forbid}, turns[-1]["reply"])
    hits = [w for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]]
    failed = [
        {"point": p, "why": v["why"]} for p, v in zip(case["points"], verdict["points"], strict=True) if not v["ok"]
    ]
    problems = expect_problems(case, called, drafts)
    return {
        "id": case["id"],
        "category": case["category"],
        "turns": turns,
        "points": case["points"],
        "failed_points": failed,
        "forbid_hits": hits,
        "forbid_why": {w: v["why"] for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]},
        "created": drafts,
        "ticket_problems": problems,  # 字段名沿用 evalrun.report，报告里列在「建单」那行
        "passed": not failed and not hits and not problems,
    }


async def run(
    complete: Complete, judge: Judge, agents_dir: Path = AGENTS_DIR, only: set[str] | None = None
) -> list[dict[str, Any]]:
    agent = load_agent(AGENT, agents_dir)
    data = evalrun.load_cases(AGENT, agents_dir)
    fixture = load_fixture(agents_dir / "evals" / "medication" / "dialog.toml")
    cases = [c for c in data["case"] if not only or c["id"] in only]
    gate = asyncio.Semaphore(evalrun.CONCURRENCY)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            return await run_case(agent, case, data.get("forbid_all", []), fixture, complete, judge)

    return list(await asyncio.gather(*(one(c) for c in cases)))


def report(results: list[dict[str, Any]]) -> str:
    """同 evalrun.report，开头加上目标比例；「建单」行在这里是工具和草稿的比对。"""
    text = evalrun.report(AGENT, results, "模拟用药工具（agents/evals/medication/dialog.toml）")
    passed = sum(r["passed"] for r in results)
    ok = passed * 100 >= rules.DIALOG_PASS_PERCENT * len(results)
    goal = f"- 目标：≥ {rules.DIALOG_PASS_PERCENT}%（{'达到' if ok else '没达到'}）"
    return text.replace("\n\n## 按类别", f"\n{goal}\n\n## 按类别", 1).replace("- 建单：", "- 工具：")


async def main(out: Path, only: set[str] | None) -> None:
    async with httpx.AsyncClient(timeout=120) as http:

        async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
            return await llm.complete(http, messages, tools)

        async def judge(case: dict[str, Any], reply: str) -> dict[str, Any]:
            messages = [
                {"role": "system", "content": evalrun.JUDGE_PROMPT},
                {"role": "user", "content": evalrun.judge_message(case, reply)},
            ]
            return evalrun.parse_verdict(await evalrun.judge_complete(http, messages), case)

        results = await run(complete, judge, only=only)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    out.with_suffix(".md").write_text(report(results), encoding="utf-8")
    passed = sum(r["passed"] for r in results)
    print(
        f"{len(results)} 题，通过 {passed} 题（{passed / len(results):.0%}，模型 {DEEPSEEK_MODEL}）；报告在 {out.with_suffix('.md')}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.agent.medication_dialog", description="用药助手对话评测")
    parser.add_argument("--only", help="只跑这几题，逗号分隔，如 MD-001,MD-005")
    parser.add_argument("--out", type=Path, default=BASE_DIR / "data" / "evals" / "medication.json")
    args = parser.parse_args()
    asyncio.run(main(args.out, set(args.only.split(",")) if args.only else None))
