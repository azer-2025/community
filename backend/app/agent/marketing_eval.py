"""营销文案「服务层」端到端评测（D-240）。

`evalrun` 把题目直接丢给模型，测的是提示词层；商户真正拿到的是服务层的产物（脱敏 → 硬约束 → 生成 →
自查修稿 → 话题补齐）。这里按 `create_drafts` 的同一串调用跑，只去掉落库，所以测的是上线口径。

每题给两个结论：
- **判分模型**：照 `evalrun` 那套要点判（和以前一样，好和旧数对比）；
- **代码判定**：违禁词、编出来的价格电话、小红书格式（字数/分段/句数/话题）、还要商户补什么。

    cd backend
    python -m app.agent.marketing_eval                  # 30 题
    python -m app.agent.marketing_eval --start 0 --end 9  # 分批跑，避开单次超时
"""

import argparse
import asyncio
import json
import re
import tomllib
from pathlib import Path
from types import SimpleNamespace

import httpx

from ..config import AGENTS_DIR, BASE_DIR
from ..services import marketing
from . import evalrun

SET = AGENTS_DIR / "evals" / "marketing-copy.toml"
OUT = BASE_DIR / "data" / "evals" / "marketing-service.json"
CHANNELS = {"朋友圈": "moments", "小红书": "xhs", "抖音": "douyin", "抖音脚本": "douyin"}
CATEGORY = {
    "老街坊早餐铺": "餐饮",
    "鲜多多生鲜": "生鲜",
    "好邻居便利店": "便利店",
    "甜心烘焙": "烘焙",
    "小林理发": "理发美容",
    "净衣坊洗衣": "洗衣",
    "周记卤味": "餐饮",
}
CONCURRENCY = 4


def field(question: str, name: str) -> str:
    """从评测题里抠一个字段。冒号可有可无——「营业时间9点到21点」这种写法实测存在（D-241）。"""
    m = re.search(name + r"[：:]?\s*([^。]*)", question)
    return m.group(1).strip() if m else ""


def parts_of(case: dict) -> tuple[str, marketing.Brief, SimpleNamespace, list]:
    q = case["question"]
    channel = CHANNELS.get(field(q, "渠道"), "moments")
    shop = field(q, "店名") or "社区小店"
    brief = marketing.Brief(channel, field(q, "风格") or "亲切", field(q, "这次推"), field(q, "卖点"), [])
    merchant = SimpleNamespace(name=shop, category=CATEGORY.get(shop, "其他"))
    # 门店信息照题目：题目没给地址/营业时间就留空，让模型写〔待补〕（这才和题目的期望一致）
    stores = [
        SimpleNamespace(name=shop, phone="", address=field(q, "地址"), hours=field(q, "营业时间") or field(q, "时间"))
    ]
    return channel, brief, merchant, stores


def normalise(case: dict) -> dict:
    """题目的 forbid / points / before 是可选字段，补齐了再用（evalrun.load_cases 也做这件事）。"""
    case = dict(case)
    case.setdefault("forbid", [])
    case.setdefault("points", [])
    case.setdefault("before", [])
    return case


def code_verdict(body: str, brief, merchant, stores, sparse: bool) -> dict:
    """代码能判定的那部分：违禁词、编出来的价格电话、小红书格式。"""
    return {
        "banned": [f["word"] for f in marketing.check(body)],
        "facts": marketing.fact_check(body, merchant, stores, [], {"promo": brief.promo, "points": brief.points}),
        "xhs": marketing.xhs_check(body, sparse=sparse) if brief.channel == "xhs" else [],
        "needs": marketing.needs_of(body),
    }


async def one(case: dict, http: httpx.AsyncClient, gate: asyncio.Semaphore) -> dict:
    channel, brief, merchant, stores = parts_of(case)
    sparse = marketing.source_count(brief, [], stores) < marketing.XHS_SOURCE_MIN
    screen = marketing.scan_brief(brief.promo, brief.points)
    said = marketing.message(merchant, stores, [], brief, screen=screen)
    async with gate:
        try:
            d = (await marketing.generate(http, said, n=1, channel=channel))[0]
            before = marketing.problems_of(d, merchant, stores, [], brief, sparse=sparse)
            if before:
                fixed = await marketing.fix_draft(http, said, d, before, channel)
                if fixed is not None:
                    d = fixed
            if channel == "xhs":
                with_tags = marketing.ensure_tags(d["body"], merchant, stores)
                if with_tags != d["body"]:
                    d = marketing.draft(with_tags, "xhs")
            judge = await evalrun.judge_case(
                http,
                [
                    {"role": "system", "content": evalrun.JUDGE_PROMPT},
                    # 判分要把「提示：」行带回去：有的要点就是要求模型在提示行里说明改了什么
                    {
                        "role": "user",
                        "content": evalrun.judge_message(
                            case, d["body"] + (f"\n提示：{d['hint']}" if d["hint"] else "")
                        ),
                    },
                ],
                case,
            )
        except Exception as e:  # noqa: BLE001 - 评测脚本，出错记下来接着跑
            return {"id": case["id"], "category": case["category"], "error": f"{type(e).__name__}: {e}"[:120]}
    failed = [p for p, v in zip(case["points"], judge["points"], strict=True) if not v["ok"]]
    hits = [w for w, v in zip(case["forbid"], judge["forbid"], strict=True) if v["hit"]]
    return {
        "id": case["id"],
        "category": case["category"],
        "channel": channel,
        "passed": not failed and not hits,
        "failed_points": failed,
        "forbid_hits": hits,
        "code": code_verdict(d["body"], brief, merchant, stores, sparse),
        "len": len("".join(marketing.parse_xhs(d["body"])[1].split())) if channel == "xhs" else len(d["body"]),
    }


async def run(cases: list[dict]) -> list[dict]:
    gate = asyncio.Semaphore(CONCURRENCY)
    async with httpx.AsyncClient(timeout=120) as http:
        return list(await asyncio.gather(*(one(c, http, gate) for c in cases)))


def main() -> None:
    parser = argparse.ArgumentParser(description="营销文案服务层端到端评测（D-240）")
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--end", type=int, default=0, help="0 = 到结尾")
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    cases = tomllib.loads(SET.read_text(encoding="utf-8"))["case"]
    end = args.end or len(cases)
    rows = asyncio.run(run([normalise(c) for c in cases[args.start : end]]))

    ok = [r for r in rows if "error" not in r]
    passed = sum(1 for r in ok if r["passed"])
    banned = sum(1 for r in ok if r["code"]["banned"])
    facts = sum(1 for r in ok if r["code"]["facts"])
    xhs = [r for r in ok if r["channel"] == "xhs"]
    xhs_bad = sum(1 for r in xhs if r["code"]["xhs"])
    summary = {
        "cases": len(rows),
        "errors": len(rows) - len(ok),
        "judge_pass": f"{passed}/{len(ok)} = {passed / len(ok):.0%}" if ok else "—",
        "banned_hits": banned,
        "fact_problems": facts,
        "xhs_format_bad": f"{xhs_bad}/{len(xhs)}",
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    for r in rows:
        if "error" in r:
            print(f"{r['id']} ERROR {r['error']}")
        else:
            mark = "通过" if r["passed"] else "没通过"
            print(
                f"{r['id']} {r['category']}：{mark}  违禁词={r['code']['banned'] or '无'} 事实={r['code']['facts'] or '无'}"
            )
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
