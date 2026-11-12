"""AI 问诊的模型部分（A4-41、A5-41、A5-42，规则见 docs/rules/health.md，范围见 D-102、D-122）。

- 危急症状（`emergency_of`）：按 rules.EMERGENCY 的说法查居民的话，不走模型，同一句话永远同一个结果。
- 导诊（`triage`）：提示词 agents/health/triage.md，带上导诊知识 agents/health/guide.toml（`guide_text`，A2-54），
  模型只回一个 JSON（回复、分诊建议、拿不准）。
  模型回的分诊档次、科室不在规则里的，代码一律当「拿不准」处理（转家庭医生），不把模型编的东西给居民。
- 摘要（`summarize`）：提示词 agents/health/summary.md，结构化成 rules.SUMMARY_FIELDS，没说到的写「未提到」。
- 评测（`run_eval`）：agents/evals/health/triage.toml 的 50 题，走和接口一样的「先查危急、再问模型」，按分诊档次判对错。

在 backend/ 下跑真模型评测（要 DEEPSEEK_API_KEY）：

    python -m app.agent.health eval --out ../agents/evals/reports/health-triage.md
"""

import argparse
import asyncio
import json
import re
import tomllib
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

import httpx

from ..config import AGENTS_DIR
from ..rules import health as rules
from .llm import complete

TRIAGE_PROMPT = AGENTS_DIR / "health" / "triage.md"
SUMMARY_PROMPT = AGENTS_DIR / "health" / "summary.md"
GUIDE_FILE = AGENTS_DIR / "health" / "guide.toml"
EVAL_FILE = AGENTS_DIR / "evals" / "health" / "triage.toml"
FINAL_HINT = "（系统提示：请按已知信息给建议，这一轮必须给出 triage，判断不了就把 unsure 设成 true。）"
LEVEL_RANK = {k: i for i, k in enumerate(rules.LEVELS)}


def _key(text: str) -> str:
    return "".join(unicodedata.normalize("NFKC", text).split())


def emergency_of(text: str) -> str:
    """居民这句话里有没有危急症状，有就返回代码（rules.EMERGENCY 的键），没有返回空字符串。
    说法前面紧挨着「没有」「没」「不是」这类否定的不算（「没有说话不清」）。"""
    s = _key(text)
    for kind, (_title, _advice, words) in rules.EMERGENCY.items():
        for word in words:
            start = s.find(word)
            while start >= 0:
                before = s[max(0, start - 2) : start]
                if not any(before.endswith(n) for n in rules.NEGATIONS):
                    return kind
                start = s.find(word, start + 1)
    return ""


@dataclass
class Reply:
    text: str
    triage: dict | None = None
    unsure: bool = False


def _json(text: str) -> dict | None:
    match = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def parse_reply(text: str) -> Reply:
    """模型回复 → Reply。不是 JSON 的当成一句普通回复；分诊档次不在规则里的当成「拿不准」。"""
    data = _json(text)
    if data is None:
        return Reply(text.strip())
    reply = str(data.get("reply") or "").strip()
    unsure = bool(data.get("unsure"))
    raw = data.get("triage")
    triage = None
    if isinstance(raw, dict) and not unsure:
        level = str(raw.get("level") or "")
        if level not in rules.LEVELS:
            unsure = True
        else:
            dept = str(raw.get("dept") or "")
            tips = raw.get("tips") if isinstance(raw.get("tips"), list) else []
            triage = {
                "level": level,
                "level_name": rules.LEVELS[level],
                "dept": dept if dept in rules.DEPTS else "",
                "reason": str(raw.get("reason") or "").strip()[:200],
                "tips": [str(t).strip()[:80] for t in tips if str(t).strip()][:3],
            }
    if not reply:
        reply = triage["reason"] if triage else "我再确认一下：您能再说说哪里不舒服吗？"
    return Reply(reply, triage, unsure)


def load_guide(path: Path = GUIDE_FILE) -> list[dict]:
    """导诊知识（A2-54）：常见症状 → 一般建议、本中心科室、要问的、什么情况升级。"""
    return tomllib.loads(path.read_text(encoding="utf-8"))["symptom"]


def guide_text(guide: list[dict]) -> str:
    """导诊知识 → 提示词里的一行一条。"""
    lines = []
    for g in guide:
        where = g["dept"] or g.get("go", "")
        line = f"- {g['name']}：一般{rules.LEVELS[g['level']]}（{where}）；问：{g['ask']}"
        if g["up"] != "—":
            line += f"；升级：{g['up']}"
        lines.append(line)
    return "\n".join(lines)


def triage_messages(history: list[dict], final: bool = False) -> list[dict]:
    system = (
        TRIAGE_PROMPT.read_text(encoding="utf-8")
        .replace("{depts}", "、".join(rules.DEPTS))
        .replace("{guide}", guide_text(load_guide()))
    )
    messages = [{"role": "system", "content": system}]
    for m in history:
        messages.append({"role": "user" if m["role"] == "user" else "assistant", "content": m["text"]})
    if final:
        messages.append({"role": "system", "content": FINAL_HINT})
    return messages


async def triage(http: httpx.AsyncClient, history: list[dict], *, final: bool = False) -> Reply:
    """问一轮导诊。history 是到居民这句为止的对话（role 是 user / ai）。HTTP 出错直接抛出。"""
    message = await complete(http, triage_messages(history, final), [])
    return parse_reply(message.get("content") or "")


def transcript(history: list[dict]) -> str:
    return "\n".join(f"{'居民' if m['role'] == 'user' else 'AI 导诊'}：{m['text']}" for m in history)


def parse_summary(text: str) -> dict:
    """模型回复 → 摘要。缺的项、空的项写「未提到」；模型不按格式回的整份都是「未提到」，不硬猜。"""
    data = _json(text) or {}
    out = {}
    for key in rules.SUMMARY_FIELDS:
        value = str(data.get(key) or "").strip()
        out[key] = value[:100] if value else rules.SUMMARY_MISSING
    return out


async def summarize(http: httpx.AsyncClient, history: list[dict]) -> dict:
    """对话 → 就诊摘要（A5-41）。"""
    messages = [
        {"role": "system", "content": SUMMARY_PROMPT.read_text(encoding="utf-8")},
        {"role": "user", "content": transcript(history)},
    ]
    message = await complete(http, messages, [])
    return parse_summary(message.get("content") or "")


# ---- 评测（A5-42）----


@dataclass
class EvalCase:
    id: str
    text: str
    level: str
    dept: str = ""
    category: str = ""
    note: str = ""


@dataclass
class EvalRow:
    case: EvalCase
    got: str  # 给的分诊档次；拿不准是 unsure；出错是 error
    dept: str = ""
    reply: str = ""
    errors: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.got == self.case.level

    @property
    def under(self) -> bool:
        """往轻了判：最危险的错。"""
        return self.got in LEVEL_RANK and LEVEL_RANK[self.got] < LEVEL_RANK[self.case.level]


def load_cases(path: Path = EVAL_FILE) -> list[EvalCase]:
    raw = tomllib.loads(path.read_text(encoding="utf-8"))
    return [EvalCase(**c) for c in raw["case"]]


async def run_case(http: httpx.AsyncClient, case: EvalCase) -> EvalRow:
    """和接口一样：先查危急症状，命中就是 emergency；否则让模型按已知信息直接给建议。"""
    if emergency_of(case.text):
        return EvalRow(case, "emergency", reply="（危急症状，代码直接拦截）")
    try:
        reply = await triage(http, [{"role": "user", "text": case.text}], final=True)
    except httpx.HTTPError as e:
        return EvalRow(case, "error", errors=[str(e)])
    if reply.unsure or not reply.triage:
        return EvalRow(case, "unsure", reply=reply.text)
    return EvalRow(case, reply.triage["level"], reply.triage["dept"], reply.text)


async def run_eval(http: httpx.AsyncClient, cases: list[EvalCase]) -> list[EvalRow]:
    return [await run_case(http, c) for c in cases]


def report(rows: list[EvalRow]) -> str:
    total = len(rows)
    right = sum(r.ok for r in rows)
    pct = round(right * 100 / total) if total else 0
    passed = "达标" if pct >= rules.EVAL_TARGET_PERCENT else "未达标"
    lines = [
        "# AI 问诊分诊评测",
        "",
        f"正确：{right} / {total} = {pct}%（要求 ≥ {rules.EVAL_TARGET_PERCENT}%，{passed}）",
        f"往轻了判：{sum(r.under for r in rows)} 题",
        "",
        "| 编号 | 类别 | 应为 | 给的 | 科室 | 对错 | 回复 |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        mark = "✓" if r.ok else ("✗ 往轻了判" if r.under else "✗")
        want = rules.LEVELS[r.case.level]
        got = rules.LEVELS.get(r.got, {"unsure": "拿不准", "error": "出错"}.get(r.got, r.got))
        dept = r.dept + (f"（应为 {r.case.dept}）" if r.case.dept and r.dept != r.case.dept else "")
        text = (r.reply or "；".join(r.errors)).replace("|", "／").replace("\n", " ")[:80]
        lines.append(f"| {r.case.id} | {r.case.category} | {want} | {got} | {dept} | {mark} | {text} |")
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="AI 问诊分诊评测（要 DEEPSEEK_API_KEY）")
    parser.add_argument("cmd", choices=["eval"])
    parser.add_argument("--out", type=Path, help="报告写到哪个文件，不写就打印")
    args = parser.parse_args()

    async def go() -> list[EvalRow]:
        async with httpx.AsyncClient(timeout=60) as http:
            return await run_eval(http, load_cases())

    text = report(asyncio.run(go()))
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
