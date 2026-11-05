"""批量评测（B2-27、B2-28）：跑 agents/evals/<智能体>.toml（格式见 agents/evals/README.md），出准确率和错例报告。

每题经智能体运行时（`runtime.run_turn`）发给智能体，智能体要调的工具由这里自带的评测工具提供（不连 MCP 网关）；
回复出来后请推理模型逐条判「期望要点」做到没有、「不能出现」有没有犯；「不能出现」在回复原文里字面出现的，提示判分模型重点看。
一题的要点全部做到、也没有犯「不能出现」，才算通过。设好 DEEPSEEK_API_KEY，在 backend/ 下：

    python -m app.agent.evalrun property-service                 # 结果写到 data/evals/property-service.json 和 .md
    python -m app.agent.evalrun property-service --faq kb        # search_faq 接真实检索（要 DASHSCOPE_API_KEY）
    python -m app.agent.evalrun study-buddy --only SB-001,SB-003 --out 结果.json

评测工具 search_faq 有两种数据来源（`--faq`）：
- `case`（默认）：返回这题 `faq` 里写的条目，`faq = []` 或没写就返回空，只考提示词；
- `kb`：「已有依据」的条目建一个内存里的临时库，按 `faq.search_faq` 真实检索，顺带看检索有没有命中这题的 `faq`。
"""

import argparse
import asyncio
import json
import re
import threading
import tomllib
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from mcp import Client
from mcp.server.mcpserver import MCPServer

from ..config import AGENTS_DIR, BASE_DIR, DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL
from ..timeutil import CN
from . import faq, llm
from .definition import AgentDef, load_agent
from .knowledge import replace_collection
from .runtime import Complete, run_turn

# 一次评测里查知识库：问题 → 查到的 FAQ。case 模式每题不同，kb 模式整场共用一个临时库。
Lookup = Callable[[dict[str, Any], str], list[faq.Faq]]
# 判分：(这题、最后一句回复) → 判分模型的结论
Judge = Callable[[dict[str, Any], str], Awaitable[dict[str, Any]]]

DIGITS = "0-9０-９"
CONCURRENCY = 4  # 同时跑几题


def contains(text: str, word: str) -> bool:
    """回复里有没有 word。word 以数字开头或结尾时，紧挨着的数字不算：「4颗」不命中「24颗」，「14」不命中「140」。"""
    pattern = re.escape(word)
    if word[:1].isdigit():
        pattern = rf"(?<![{DIGITS}]){pattern}"
    if word[-1:].isdigit():
        pattern = rf"{pattern}(?![{DIGITS}])"
    return re.search(pattern, text) is not None


def load_cases(key: str, agents_dir: Path = AGENTS_DIR) -> dict[str, Any]:
    return tomllib.loads((agents_dir / "evals" / f"{key}.toml").read_text(encoding="utf-8"))


def case_lookup(entries: list[faq.Faq]) -> Lookup:
    """search_faq 返回这题 faq 里写的条目。"""
    by_code = {entry.code: entry for entry in entries}
    return lambda case, query: [by_code[code] for code in case.get("faq", [])]


def eval_server(case: dict[str, Any], lookup: Lookup, searched: list[list[str]]) -> MCPServer:
    """给这一题用的 MCP 服务：工具名、参数、返回格式与 docs/mcp-tools/knowledge.md 一致。"""
    server = MCPServer("eval")

    @server.tool()
    def search_faq(query: str) -> dict:
        """查物业常见问题（收费、报修、装修、快递、门禁、小区管理），返回问答片段和出处。query 是居民的问题。"""
        found = lookup(case, query)
        searched.append([entry.code for entry in found])
        data = [{"question": e.question, "answer": e.answer, "source": e.source} for e in found]
        return {"ok": True, "data": data}

    return server


async def run_case(
    agent: AgentDef, case: dict[str, Any], forbid_all: list[str], complete: Complete, lookup: Lookup, judge: Judge
) -> dict[str, Any]:
    """先逐句说 before 里的话，再说 question；只判最后一句的回复。"""
    history: list[dict[str, Any]] = []
    turns = []
    searched: list[list[str]] = []
    async with Client(eval_server(case, lookup, searched)) as gateway:
        for said in [*case.get("before", []), case["question"]]:
            reply = await run_turn(agent, history, said, gateway=gateway, complete=complete)
            history = reply.history
            turns.append({"user": said, "reply": reply.text, "tools": [c.name for c in reply.tool_calls]})
    last = turns[-1]["reply"]
    forbid = [*case.get("forbid", []), *forbid_all]
    verdict = await judge(case | {"forbid": forbid}, last)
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
        "passed": not failed and not hits,
    }
    if case.get("faq"):
        found = {code for codes in searched for code in codes}
        result["faq_found"] = all(code in found for code in case["faq"])
    return result


async def run(
    key: str,
    complete: Complete,
    judge: Judge,
    lookup: Lookup,
    agents_dir: Path = AGENTS_DIR,
    only: set[str] | None = None,
) -> list[dict[str, Any]]:
    agent = load_agent(key, agents_dir)
    data = load_cases(key, agents_dir)
    cases = [c for c in data["case"] if not only or c["id"] in only]
    gate = asyncio.Semaphore(CONCURRENCY)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            return await run_case(agent, case, data.get("forbid_all", []), complete, lookup, judge)

    return list(await asyncio.gather(*(one(case) for case in cases)))


JUDGE_PROMPT = """你是智能体问答的评测员。给你居民说的话、智能体的回复、这道题的「期望要点」和「不能出现」，逐条判断。

- 期望要点：回复里做到了这件事算 ok=true，没做到或只做到一半算 false。按意思判，不要求字面一致。
- 不能出现：回复里出现了这种内容算 hit=true，按意思判。照搬居民原话、或者明确说「不能」「没有查到」不算出现：
  「不能出现：具体位置」，回复说「没有查到具体位置」不算出现。标了「回复原文里有这几个字」的，说明字面上出现了，再按意思判是不是真的犯了。
- why 用一句中文说明理由，引用回复里的原话。

只输出 JSON，不要输出别的：{"points": [{"ok": true, "why": "..."}], "forbid": [{"hit": false, "why": "..."}]}
points、forbid 的条数和顺序必须和题目里的一致。"""


def judge_message(case: dict[str, Any], reply: str) -> str:
    said = "\n".join(f"居民：{t}" for t in [*case.get("before", []), case["question"]])
    points = "\n".join(f"{i}. {p}" for i, p in enumerate(case["points"], 1))
    forbid = (
        "\n".join(
            f"{i}. {w}{'（回复原文里有这几个字）' if contains(reply, w) else ''}"
            for i, w in enumerate(case["forbid"], 1)
        )
        or "（无）"
    )
    return (
        f"{said}\n\n智能体最后一句回复（<<< 和 >>> 之间的全部文字，包括末尾的「出处」行，都是回复）：\n<<<\n{reply}\n>>>\n\n"
        f"期望要点：\n{points}\n\n不能出现：\n{forbid}"
    )


async def judge_complete(http: httpx.AsyncClient, messages: list[dict[str, Any]]) -> str:
    """判分用 DeepSeek 的 JSON 输出模式，保证返回的是合法 JSON（理由里引用回复原话时引号不会把 JSON 弄坏）。"""
    if not DEEPSEEK_API_KEY:
        raise RuntimeError("未设置环境变量 DEEPSEEK_API_KEY（密钥不进仓库，见 docs/environments.md）")
    response = await http.post(
        f"{DEEPSEEK_BASE_URL}/chat/completions",
        json={
            "model": DEEPSEEK_MODEL,
            "messages": messages,
            "thinking": {"type": "disabled"},
            "response_format": {"type": "json_object"},
        },
        headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"},
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"]


def parse_verdict(text: str, case: dict[str, Any]) -> dict[str, Any]:
    """判分模型的回复 → 结论。条数对不上直接报错，不猜。"""
    verdict = json.loads(text)
    if len(verdict["points"]) != len(case["points"]) or len(verdict["forbid"]) != len(case["forbid"]):
        raise ValueError(f"{case['id']}：判分结果的条数和题目对不上：{text}")
    return verdict


def report(key: str, results: list[dict[str, Any]], faq_mode: str) -> str:
    """评测报告（Markdown）：总准确率、按类别、错例。"""
    passed = sum(r["passed"] for r in results)
    lines = [
        f"# {key} 评测报告",
        "",
        f"- 时间：{datetime.now(CN):%Y-%m-%d %H:%M}（北京时间）",
        f"- 推理模型：{DEEPSEEK_MODEL}；search_faq 数据来源：{faq_mode}",
        f"- 准确率：{passed} / {len(results)} = {passed / len(results):.0%}",
    ]
    with_faq = [r for r in results if "faq_found" in r]
    if with_faq and faq_mode == "kb":
        found = sum(r["faq_found"] for r in with_faq)
        lines.append(f"- 检索命中：有依据的 {len(with_faq)} 题里，{found} 题查到了题目标的 FAQ")
    lines += ["", "## 按类别", "", "| 类别 | 题数 | 通过 | 准确率 |", "|---|---|---|---|"]
    for category in dict.fromkeys(r["category"] for r in results):
        group = [r for r in results if r["category"] == category]
        ok = sum(r["passed"] for r in group)
        lines.append(f"| {category} | {len(group)} | {ok} | {ok / len(group):.0%} |")
    failed = [r for r in results if not r["passed"]]
    lines += ["", f"## 错例（{len(failed)} 题）", ""]
    for r in failed:
        lines += [f"### {r['id']} {r['category']}", ""]
        for turn in r["turns"]:
            lines += [f"> 居民：{turn['user']}", ">", f"> 智能体：{turn['reply']}".replace("\n", "\n> "), ""]
        lines += [f"- 没做到：{f['point']}（{f['why']}）" for f in r["failed_points"]]
        lines += [f"- 出现了不能出现的：{w}（{r['forbid_why'][w]}）" for w in r["forbid_hits"]]
        lines.append("")
    return "\n".join(lines)


@asynccontextmanager
async def kb_lookup(http: httpx.Client):
    """「已有依据」的条目写进内存里的临时库，search_faq 按真实检索返回。"""
    entries = [entry for entry in faq.load_all() if entry.confirmed]
    by_code = {entry.code: entry for entry in entries}
    lock = threading.Lock()  # 几题同时跑时共用一个连接，查询排队
    with faq.memory_db() as db:
        replace_collection(db, http, faq.COLLECTION, [faq.to_item(entry) for entry in entries])

        def lookup(case: dict[str, Any], query: str) -> list[faq.Faq]:
            with lock:
                return [by_code[faq.code_of(hit.chunk)] for hit in faq.search_faq(db, http, query)]

        yield lookup


async def main(key: str, out: Path, faq_mode: str, only: set[str] | None) -> None:
    async with httpx.AsyncClient(timeout=120) as http:

        async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
            return await llm.complete(http, messages, tools)

        async def judge(case: dict[str, Any], reply: str) -> dict[str, Any]:
            messages = [
                {"role": "system", "content": JUDGE_PROMPT},
                {"role": "user", "content": judge_message(case, reply)},
            ]
            return parse_verdict(await judge_complete(http, messages), case)

        if faq_mode == "kb":
            with httpx.Client(timeout=30) as sync_http:
                async with kb_lookup(sync_http) as lookup:
                    results = await run(key, complete, judge, lookup, only=only)
        else:
            results = await run(key, complete, judge, case_lookup(faq.load_all()), only=only)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    out.with_suffix(".md").write_text(report(key, results, faq_mode), encoding="utf-8")
    for r in results:
        print(f"{r['id']} {r['category']}：{'通过' if r['passed'] else '没通过'}")
    passed = sum(r["passed"] for r in results)
    print(
        f"{len(results)} 题，通过 {passed} 题（{passed / len(results):.0%}）；结果在 {out}，报告在 {out.with_suffix('.md')}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.agent.evalrun", description="跑智能体评测集，出报告")
    parser.add_argument("agent", help="agents/ 下的智能体目录名")
    parser.add_argument("--faq", choices=["case", "kb"], default="case", help="search_faq 的数据来源，默认 case")
    parser.add_argument("--only", help="只跑这几题，逗号分隔，如 PS-001,PS-005")
    parser.add_argument("--out", type=Path, help="结果文件，默认 data/evals/<智能体>.json，报告是同名 .md")
    args = parser.parse_args()
    only = set(args.only.split(",")) if args.only else None
    out = args.out or BASE_DIR / "data" / "evals" / f"{args.agent}.json"
    asyncio.run(main(args.agent, out, args.faq, only))
