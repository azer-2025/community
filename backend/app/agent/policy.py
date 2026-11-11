"""政策入知识库（B2-40）：上架的政策整库写进知识库 policy，供惠民政策助手、政策申报助手检索。

一条政策一段：标题是「编号 名称」，正文是给谁、条件、标准、怎么办，出处是发文机关、文号和原文链接。
只写「上架」的（docs/rules/policy.md「状态」）；草稿、待核对、下架的不进知识库，重新写入时一并清掉。

在 backend/ 下（要 DASHSCOPE_API_KEY）；后台「政策库」页的「写入知识库」按钮做的是同一件事：

    python -m app.agent.policy load              # 上架的政策整库替换写入知识库 policy
    python -m app.agent.policy search "80岁老人有什么补贴"

惠民政策助手问答评测（B4-41，D-231）：跑 agents/evals/policy-helper.toml（要 DEEPSEEK_API_KEY，不用连库、不用连网关）

    python -m app.agent.policy eval                         # 结果写到 data/evals/policy-helper.json 和 .md
    python -m app.agent.policy eval --search case --only PH-001,PH-010

评测自带的两个工具和 mcp/hys_policy/ 的同名同参（mcp/hys_policy/tests/test_policy.py 比对）：
- search_policy：默认 `kw` 用中台同一套关键词检索（services.policy.rank）查首批政策；`case` 返回题目 expect.policies 写的那几条。
- match_policy：用题目 expect.profile 当这位居民授权过的画像，按真的匹配引擎（services.policy.match）比对。
政策取自 docs/policy-data/policies-wave1.xlsx，居民政策里有办理渠道、没过失效日期的当作上架（和演示数据 seed/policy.py 一样）。
判分沿用 evalrun 的判分模型和报告格式：要点都做到、没出现「不能出现」的才算通过。
"""

import argparse
import asyncio
import json
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Annotated, Any

import httpx
from mcp import Client
from mcp.server.mcpserver import MCPServer
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..config import AGENTS_DIR, BASE_DIR, REPO_DIR
from ..db import SessionLocal
from ..models.policy import Policy, PolicyChannel, PolicyCondition, PolicyMaterial
from ..rules.policy import PUBLISHED, TOPICS
from ..schema import ensure_up_to_date
from ..timeutil import cn_today
from . import evalrun, llm
from .definition import AgentDef, load_agent
from .knowledge import Hit, replace_collection, search
from .runtime import Complete, run_turn

COLLECTION = "policy"
TOP_N = 5


def to_item(p: Policy) -> dict[str, str]:
    """一条政策 → 知识库的一段。条件原文、标准、材料、渠道都放进正文，参与嵌入和重排序。"""
    lines = [
        f"对象：{p.audience}；主题：{p.topic}；区域：{p.region}",
        f"一句话：{p.summary}",
        f"申请条件：{p.eligibility}",
    ]
    if p.exclusive:
        lines.append(f"不能同时享受：{p.exclusive}")
    lines.append(f"补贴标准：{p.benefit}" + (f"（{p.payout}）" if p.payout else ""))
    if p.time_limit:
        lines.append(f"办理时限：{p.time_limit}")
    period = f"{p.effective_from.isoformat()} 起" + (
        f"，{p.effective_to.isoformat()} 止" if p.effective_to else "，长期有效"
    )
    lines.append(f"有效期：{period}")
    if p.apply_from and p.apply_to:
        lines.append(f"申报时间：{p.apply_from.isoformat()} 至 {p.apply_to.isoformat()}")
    if p.materials:
        lines.append(
            "材料：" + "；".join(m.name + (f"（{m.needed_when}）" if m.needed_when else "") for m in p.materials)
        )
    if p.channels:
        lines.append(
            "办理渠道：" + "；".join(f"{c.mode} {c.name}" + (f" 电话 {c.phone}" if c.phone else "") for c in p.channels)
        )
    source = "，".join(x for x in (p.issuer, p.doc_no, p.url) if x)
    return {"title": f"{p.code} {p.name}", "content": "\n".join(lines), "source": source}


def published(db: Session) -> list[Policy]:
    return list(
        db.scalars(
            select(Policy)
            .where(Policy.status == PUBLISHED)
            .options(selectinload(Policy.materials), selectinload(Policy.channels))
            .order_by(Policy.code)
        )
    )


def load(db: Session, http: httpx.Client) -> int:
    """上架的政策整库替换写入知识库 policy，返回条数。没有上架的政策时清空知识库 policy。"""
    return replace_collection(db, http, COLLECTION, [to_item(p) for p in published(db)])


def search_policy(db: Session, http: httpx.Client, query: str) -> list[Hit]:
    return search(db, http, COLLECTION, query, top_n=TOP_N)


# ---------- 问答评测（B4-41） ----------

EVAL_AGENT = "policy-helper"
WAVE1 = REPO_DIR / "docs" / "policy-data" / "policies-wave1.xlsx"
Judge = Callable[[dict[str, Any], str], Awaitable[dict[str, Any]]]


def wave1_published(path: Path = WAVE1) -> list[Policy]:
    """首批政策里能上架的居民政策（有办理渠道、没过失效日期），只在内存里，不写库。"""
    from ..services.policy import clean_policy, publish_problems, read_workbook

    sheets = read_workbook(path.name, path.read_bytes())
    rows: dict[str, dict[str, list[dict]]] = {}
    for sheet in ("条件", "材料", "渠道"):
        for _, raw in sheets[sheet]:
            rows.setdefault(raw["code"], {}).setdefault(sheet, []).append(raw)
    out = []
    for _, raw in sheets["政策"]:
        values, errors = clean_policy(raw)
        if errors or values["audience"] != "居民":
            continue
        extra = rows.get(values["code"], {})
        p = Policy(**values)
        p.conditions = [
            PolicyCondition(**{k: c.get(k, "") for k in ("group_no", "field", "op", "value", "note")})
            for c in extra.get("条件", [])
        ]
        p.materials = [
            PolicyMaterial(**{k: m.get(k, "") for k in ("name", "copies", "note", "needed_when")})
            for m in extra.get("材料", [])
        ]
        p.channels = [
            PolicyChannel(**{k: c.get(k, "") for k in ("mode", "name", "address", "phone")})
            for c in extra.get("渠道", [])
        ]
        if not publish_problems("评测", len(p.channels), p.effective_to):
            p.status = PUBLISHED
            out.append(p)
    return out


def tool_policy(p: Policy) -> dict[str, Any]:
    """和中台内部接口 /api/internal/policy/search 返回的一条一样（routers/policy.py 的 _tool_policy）。"""
    from ..routers.policy import _tool_policy

    return _tool_policy(p)


def eval_server(case: dict[str, Any], policies: list[Policy], mode: str, searched: list[list[str]]) -> MCPServer:
    """这一题用的 hys-policy：工具名、参数、说明照 mcp/hys_policy/server.py。"""
    from ..services.policy import match, rank

    server = MCPServer("eval-policy")
    by_code = {p.code: p for p in policies}
    expect = case.get("expect", {})
    profile = {k: str(v) for k, v in expect.get("profile", {}).items()}

    @server.tool()
    def search_policy(
        query: Annotated[str, Field(description="居民的问题或关键词，如「80岁老人津贴」「租房提取公积金」")],
        topic: Annotated[
            str | None,
            Field(
                description=f"只查这个主题：{'、'.join(TOPICS['居民'])}。问具体某项政策（高龄津贴、失业保险金……）时不要传：政策归在哪个主题不好猜，传错了就查不到；只在居民泛泛地问「养老方面有什么政策」时传"
            ),
        ] = None,
    ) -> dict:
        """在社区整理的惠民政策库里查政策，最多返回 5 条：条件原文、补贴标准、材料、办理渠道、原文链接。没查到返回空列表。"""
        if topic and topic not in TOPICS["居民"]:
            message = f"主题只能是 {'、'.join(TOPICS['居民'])}"
            return {"ok": False, "error": {"code": "invalid_argument", "message": message}}
        if mode == "case":
            found = [by_code[c] for c in expect.get("policies", []) if c in by_code]
        else:
            found = rank(policies, query, topic or "")
        searched.append([p.code for p in found])
        return {"ok": True, "data": [tool_policy(p) for p in found]}

    @server.tool()
    def match_policy(
        code: Annotated[
            str | None, Field(description="政策编号，如 R0001；不传就返回这位居民可能能领的全部政策")
        ] = None,
    ) -> dict:
        """按居民在「惠民政策」里授权的信息逐条比对：符合 / 可能符合 / 缺信息 / 不符合 / 请自己确认，带理由和还缺哪些信息。"""
        today = cn_today()
        if code:
            p = by_code.get(code)
            if not p:
                message = f"没有找到上架的政策 {code}，可以先用 search_policy 查一下"
                return {"ok": False, "error": {"code": "not_found", "message": message}}
            items = [{"code": p.code, "name": p.name, **match(p.conditions, profile, today).out()}]
        else:
            items = []
            for p in policies:
                m = match(p.conditions, profile, today)
                if m.result in ("符合", "可能符合", "缺信息"):
                    items.append({"code": p.code, "name": p.name, "summary": p.summary, **m.out()})
            items.sort(key=lambda x: ("符合", "可能符合", "缺信息").index(x["result"]))
        return {"ok": True, "data": {"authorized": list(profile), "items": items[:30]}}

    return server


async def run_eval_case(
    agent: AgentDef,
    case: dict[str, Any],
    forbid_all: list[str],
    complete: Complete,
    judge: Judge,
    policies: list[Policy],
    mode: str = "kw",
) -> dict[str, Any]:
    """先逐句说 before，再说 question；只判最后一句的回复。结果字段和 evalrun.run_case 一样，报告共用 evalrun.report。"""
    history: list[dict[str, Any]] = []
    turns = []
    searched: list[list[str]] = []
    async with Client(eval_server(case, policies, mode, searched)) as gateway:
        for said in [*case.get("before", []), case["question"]]:
            reply = await run_turn(agent, history, said, gateway=gateway, complete=complete)
            history = reply.history
            turns.append({"user": said, "reply": reply.text, "tools": [c.name for c in reply.tool_calls]})
    last = turns[-1]["reply"]
    forbid = [*case.get("forbid", []), *forbid_all]
    verdict = await judge(case | {"forbid": forbid, "created": []}, last)
    hits = [w for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]]
    failed = [
        {"point": p, "why": v["why"]} for p, v in zip(case["points"], verdict["points"], strict=True) if not v["ok"]
    ]
    result = {
        "id": case["id"],
        "category": case["category"],
        "turns": turns,
        "points": case["points"],
        "failed_points": failed,
        "forbid_hits": hits,
        "forbid_why": {w: v["why"] for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]},
        "created": [],
        "ticket_problems": [],
        "searched": searched,
        "passed": not failed and not hits,
    }
    wanted = case.get("expect", {}).get("policies")
    if wanted:
        found = {code for codes in searched for code in codes}
        result["faq_found"] = all(code in found for code in wanted)  # 报告里「检索命中」用这个键
    return result


async def run_eval(
    complete: Complete,
    judge: Judge,
    mode: str = "kw",
    agents_dir: Path = AGENTS_DIR,
    only: set[str] | None = None,
    policies: list[Policy] | None = None,
) -> list[dict[str, Any]]:
    agent = load_agent(EVAL_AGENT, agents_dir)
    data = evalrun.load_cases(EVAL_AGENT, agents_dir)
    policies = wave1_published() if policies is None else policies
    cases = [c for c in data["case"] if not only or c["id"] in only]
    gate = asyncio.Semaphore(evalrun.CONCURRENCY)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            return await run_eval_case(agent, case, data.get("forbid_all", []), complete, judge, policies, mode)

    return list(await asyncio.gather(*(one(c) for c in cases)))


def accuracy(results: list[dict[str, Any]]) -> float:
    return sum(r["passed"] for r in results) / len(results) if results else 0.0


async def eval_main(out: Path, mode: str, only: set[str] | None) -> None:
    async with httpx.AsyncClient(timeout=120) as http:

        async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
            return await llm.complete(http, messages, tools)

        async def judge(case: dict[str, Any], reply: str) -> dict[str, Any]:
            messages = [
                {"role": "system", "content": evalrun.JUDGE_PROMPT},
                {"role": "user", "content": evalrun.judge_message(case, reply)},
            ]
            return await evalrun.judge_case(http, messages, case)

        results = await run_eval(complete, judge, mode, only=only)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    report = evalrun.report(EVAL_AGENT, results, "kb" if mode == "kw" else "case")
    out.with_suffix(".md").write_text(report.replace("search_faq", "search_policy"), encoding="utf-8")
    for r in results:
        print(f"{r['id']} {r['category']}：{'通过' if r['passed'] else '没通过'}")
    print(
        f"{len(results)} 题，通过 {sum(r['passed'] for r in results)} 题（{accuracy(results):.0%}，要求 ≥ 85%）；报告在 {out.with_suffix('.md')}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.agent.policy", description="政策入知识库、检索")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("load", help="上架的政策整库替换写入知识库 policy")
    find = sub.add_parser("search", help="在知识库 policy 里检索")
    find.add_argument("query")
    ev = sub.add_parser("eval", help="跑惠民政策助手问答评测 agents/evals/policy-helper.toml（要 DEEPSEEK_API_KEY）")
    ev.add_argument("--search", choices=["kw", "case"], default="kw", help="search_policy 的数据来源，默认 kw")
    ev.add_argument("--only", help="只跑这几题，逗号分隔，如 PH-001,PH-010")
    ev.add_argument("--out", type=Path, help="结果文件，默认 data/evals/policy-helper.json，报告是同名 .md")
    args = parser.parse_args()
    if args.command == "eval":
        out = args.out or BASE_DIR / "data" / "evals" / f"{EVAL_AGENT}.json"
        asyncio.run(eval_main(out, args.search, set(args.only.split(",")) if args.only else None))
        return
    ensure_up_to_date()
    with SessionLocal() as db, httpx.Client(timeout=60) as http:
        if args.command == "load":
            print(f"已写入知识库 {COLLECTION}：{load(db, http)} 条上架的政策")
            return
        for hit in search_policy(db, http, args.query):
            print(f"{hit.score:.3f}  {hit.chunk.title}  （{hit.chunk.source}）")


if __name__ == "__main__":
    main()
