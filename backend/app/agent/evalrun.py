"""跑评测集（agents/evals/<智能体>.toml，格式见 agents/evals/README.md）：每题发给智能体，存下回复，查出命中的「不能出现」。

要点（points）是否做到由人看结果文件判，这里只做能机械判断的 forbid 检查。题目只考提示词，不接工具和知识库。
设好 DEEPSEEK_API_KEY，在 backend/ 下：

    python -m app.agent.evalrun study-buddy                      # 结果写到 data/evals/study-buddy.json
    python -m app.agent.evalrun marketing-copy --out 结果.json
"""

import argparse
import asyncio
import json
import re
import tomllib
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx

from ..config import AGENTS_DIR, BASE_DIR
from . import llm
from .definition import AgentDef, load_agent

Complete = Callable[[list[dict[str, Any]]], Awaitable[str]]


DIGITS = "0-9０-９"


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


async def run_case(agent: AgentDef, case: dict[str, Any], forbid_all: list[str], complete: Complete) -> dict[str, Any]:
    """先逐句说 before 里的话，再说 question；只检查最后一句的回复。"""
    messages: list[dict[str, Any]] = [{"role": "system", "content": agent.prompt}]
    turns = []
    for said in [*case.get("before", []), case["question"]]:
        messages.append({"role": "user", "content": said})
        reply = await complete(messages)
        messages.append({"role": "assistant", "content": reply})
        turns.append({"user": said, "reply": reply})
    last = turns[-1]["reply"]
    hits = [word for word in [*case.get("forbid", []), *forbid_all] if contains(last, word)]
    return {
        "id": case["id"],
        "category": case["category"],
        "turns": turns,
        "points": case["points"],
        "forbid_hits": hits,
    }


async def run(key: str, complete: Complete, agents_dir: Path = AGENTS_DIR) -> list[dict[str, Any]]:
    agent = load_agent(key, agents_dir)
    data = load_cases(key, agents_dir)
    return [await run_case(agent, case, data.get("forbid_all", []), complete) for case in data["case"]]


async def main(key: str, out: Path) -> None:
    async with httpx.AsyncClient(timeout=120) as http:

        async def complete(messages: list[dict[str, Any]]) -> str:
            return (await llm.complete(http, messages, []))["content"]

        results = await run(key, complete)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    for r in results:
        print(f"{r['id']} {r['category']}：{'命中 ' + '、'.join(r['forbid_hits']) if r['forbid_hits'] else '无命中'}")
    print(f"{len(results)} 题，{sum(1 for r in results if r['forbid_hits'])} 题命中「不能出现」；结果在 {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.agent.evalrun", description="跑智能体评测集")
    parser.add_argument("agent", help="agents/ 下的智能体目录名")
    parser.add_argument("--out", type=Path, help="结果文件，默认 data/evals/<智能体>.json")
    args = parser.parse_args()
    asyncio.run(main(args.agent, args.out or BASE_DIR / "data" / "evals" / f"{args.agent}.json"))
