"""一句话草稿的解析评测（D-259）：规则 vs AI，20 条真实说法逐字段比对。

用法（backend 目录）：

    python -m app.agent.draft_eval            # 只跑规则（不需要 key）
    DEEPSEEK_API_KEY=... python -m app.agent.draft_eval --ai   # 规则 + AI

产物：backend/data/evals/draft-eval.json 与 draft-eval.md
"""

import asyncio
import json
import sys
from datetime import datetime
from pathlib import Path

import httpx

from ..config import DEEPSEEK_API_KEY
from ..services import community_draft

OUT = Path(__file__).resolve().parents[2] / "data" / "evals"

# (类型, 原话, 期望字段)。标题只校验"包含的关键词"，不要求一字不差。
CASES: list[tuple[str, str, dict]] = [
    ("item", "我家有个电钻，八成新，50 块卖了，3 号楼", {"category": "tool", "price_fen": 5000, "title_has": "电钻"}),
    ("item", "婴儿推车免费送，9 成新", {"category": "baby", "price_fen": 0, "title_has": "推车"}),
    ("item", "闲置电视机，200 元，能看", {"category": "appliance", "price_fen": 20000, "title_has": "电视"}),
    ("item", "小学课外书 30 本，100 块打包", {"category": "book", "price_fen": 10000, "title_has": "书"}),
    ("item", "露营帐篷一套，150 块", {"category": "outdoor", "price_fen": 15000, "title_has": "帐篷"}),
    ("item", "折叠桌 20 元，自提", {"price_fen": 2000, "title_has": "桌"}),
    ("item", "九成新洗衣机，300", {"category": "appliance", "price_fen": 30000, "title_has": "洗衣机"}),
    ("item", "孩子的绘本一堆，白送", {"category": "book", "price_fen": 0, "title_has": "绘本"}),
    ("item", "工具箱一套 80 块，扳手锤子都有", {"category": "tool", "price_fen": 8000}),
    ("item", "烧烤架 60 元", {"category": "outdoor", "price_fen": 6000, "title_has": "烧烤"}),
    ("activity", "周六下午3点在活动室办亲子手工，30 个名额", {"place": "活动室", "capacity": 30, "hour": 15}),
    ("activity", "明天上午10点中庭旧物交换，不限人数", {"place": "中庭", "capacity": 0, "hour": 10}),
    ("activity", "周日上午9点义诊，限 40 人", {"capacity": 40, "hour": 9}),
    ("activity", "周五晚上7点广场电影，50 个名额", {"place": "广场", "capacity": 50, "hour": 19}),
    ("activity", "下周三下午2点会所读书会，20 人", {"place": "会所", "capacity": 20, "hour": 14}),
    ("activity", "周六上午9点半篮球场亲子运动会，不限", {"place": "篮球场", "capacity": 0, "hour": 9}),
    ("activity", "明天下午4点门口发快递，不用报名", {"place": "门口", "capacity": 0, "hour": 16}),
    ("activity", "周日早上8点架空层跳蚤市场，100 个名额", {"place": "架空层", "capacity": 100, "hour": 8}),
    ("activity", "本周六下午3点活动室手工课 25 个名额", {"place": "活动室", "capacity": 25, "hour": 15}),
    ("activity", "明天上午10点广场义诊，限 60 人", {"place": "广场", "capacity": 60, "hour": 10}),
]


def check(fields: dict, want: dict) -> dict[str, bool]:
    got: dict[str, bool] = {}
    if "category" in want:
        got["分类"] = fields.get("category") == want["category"]
    if "price_fen" in want:
        try:
            got["价格"] = int(float(fields.get("price_fen", -1))) == want["price_fen"]
        except (TypeError, ValueError):
            got["价格"] = False
    if "title_has" in want:
        got["标题"] = str(want["title_has"]) in str(fields.get("title", ""))
    if "capacity" in want:
        try:
            got["名额"] = int(float(fields.get("capacity", -1))) == want["capacity"]
        except (TypeError, ValueError):
            got["名额"] = False
    if "place" in want:
        place = str(fields.get("place", ""))
        got["地点"] = bool(place) and (want["place"] in place or place in want["place"])
    if "hour" in want:
        raw = str(fields.get("start", ""))
        try:
            hour = datetime.fromisoformat(raw).hour
            got["时间"] = hour == want["hour"]
        except ValueError:
            got["时间"] = False
    return got


def rule_parse(kind: str, text: str) -> dict:
    return community_draft.rule_item(text) if kind == "item" else community_draft.rule_activity(text)


async def pipeline_parse(kind: str, text: str) -> tuple[dict, str]:
    """线上走的那条：规则优先，拿不准才叫模型。"""
    async with httpx.AsyncClient(timeout=20) as http:
        result = await community_draft.parse(http, kind, text)
    return result["fields"], result["source"]


async def pure_ai_parse(kind: str, text: str) -> dict:
    """对照组：不管规则准不准，都让模型解析一遍。"""
    import json as _json
    import re as _re

    from ..agent import llm
    from ..timeutil import cn_today

    prompt = community_draft.PROMPT.replace("{today}", cn_today().isoformat()).replace("{text}", text)
    async with httpx.AsyncClient(timeout=20) as http:
        raw = await llm.complete(
            http,
            [{"role": "system", "content": "你是社区表单助手，只输出 JSON。"}, {"role": "user", "content": prompt}],
            [],
        )
    body = raw if isinstance(raw, str) else _json.dumps(raw, ensure_ascii=False)
    match = _re.search(r"\{.*\}", body, _re.S)
    fields = _json.loads(match.group(0)) if match else {}
    base = community_draft.rule_item(text) if kind == "item" else community_draft.rule_activity(text)
    return {**base, **{k: v for k, v in fields.items() if v not in (None, "")}}


async def run(use_ai: bool) -> dict:
    rows = []
    for kind, text, want in CASES:
        rule = check(rule_parse(kind, text), want)
        fields, source = await pipeline_parse(kind, text)
        pipeline = check(fields, want)
        ai = check(await pure_ai_parse(kind, text), want) if use_ai else {}
        rows.append({"kind": kind, "text": text, "rule": rule, "pipeline": pipeline, "source": source, "ai": ai})
    return rows


def summarize(rows: list[dict], key: str) -> dict:
    checks = [v for r in rows for v in r[key].values()]
    passed = sum(1 for v in checks if v)
    return {"fields": len(checks), "passed": passed, "rate": round(passed / len(checks), 3) if checks else None}


def main() -> None:
    use_ai = "--ai" in sys.argv and bool(DEEPSEEK_API_KEY)
    rows = asyncio.run(run(use_ai))
    summary = {
        "cases": len(rows),
        "rule": summarize(rows, "rule"),
        "pipeline": summarize(rows, "pipeline"),
        "ai": summarize(rows, "ai") if use_ai else None,
        "ai_calls": sum(1 for r in rows if r["source"] == "ai"),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "draft-eval.json").write_text(
        json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    lines = ["# 一句话草稿解析评测", "", f"- 用例：{summary['cases']} 条（闲置 10 / 活动 10）"]
    lines.append(
        f"- 规则：{summary['rule']['passed']}/{summary['rule']['fields']} 字段正确（{summary['rule']['rate']:.0%}）"
    )
    if summary["ai"]:
        lines.append(
            f"- AI：{summary['ai']['passed']}/{summary['ai']['fields']} 字段正确（{summary['ai']['rate']:.0%}）"
        )
    else:
        lines.append("- AI：本次没跑（没设 DEEPSEEK_API_KEY 或未加 --ai）")
    lines += ["", "| # | 类型 | 原话 | 规则 | 线上 | 纯 AI |", "|---|---|---|---|---|---|"]
    for i, r in enumerate(rows, 1):

        def fmt(d: dict[str, bool]) -> str:
            if not d:
                return "—"
            return " ".join(f"{k}{'✅' if v else '❌'}" for k, v in d.items())

        lines.append(
            f"| {i} | {'闲置' if r['kind'] == 'item' else '活动'} | {r['text']} | {fmt(r['rule'])} | {fmt(r['ai'])} |"
        )
    (OUT / "draft-eval.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))
    print(f"报告：{OUT / 'draft-eval.md'}")


if __name__ == "__main__":
    main()
