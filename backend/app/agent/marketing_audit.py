"""营销内容抽查（B5-54）：用演示库里 5 家商户的真实资料，按朋友圈、小红书、抖音脚本各写几条，逐条查违禁词和事实。

和商户在商户端点「生成」走的是同一段代码（services/marketing.message → generate），只是不存进库。每条查：

- 违禁词：services/marketing.check（docs/rules/marketing.md「违禁词」），命中就算不合格；
- 事实：价格、电话要能在商品表、门店资料、商户这次填的「这次推」「卖点」里找到（services/marketing.fact_check）；
- 格式：朋友圈 3～6 行、不超过 120 字；小红书标题不超过 20 字、话题 3～6 个；抖音 4～6 个镜头、总时长 15～30 秒；
- 〔待补：…〕：商户没给的信息模型应该写成〔待补〕，不算错，列出来给人看。

设好 AI_API_KEY（推理模型中转），连着有演示数据的库（DEV_MODE 灌过的），在 backend/ 下：

    python -m app.agent.marketing_audit                      # 30 条，报告写到 agents/evals/reports/marketing-audit.md
    python -m app.agent.marketing_audit --per 1 --out 抽查.md   # 每家每个渠道 1 条（15 条）
"""

import argparse
import asyncio
import re
from datetime import datetime
from pathlib import Path

import httpx
from sqlalchemy import select

from ..config import AGENTS_DIR, DEEPSEEK_MODEL
from ..db import SessionLocal
from ..models.merchant import Merchant
from ..models.shop import ShopProduct
from ..rules.marketing import CHANNELS, PLACEHOLDER, VIDEO_SECONDS, VIDEO_SHOTS, XHS_TAGS, XHS_TITLE_MAX
from ..rules.merchant import STATUS
from ..services import marketing
from ..timeutil import CN

OUT = AGENTS_DIR / "evals" / "reports" / "marketing-audit.md"
MOMENTS_MAX = 120  # agents/marketing-copy/prompt.md「朋友圈」：3～6 行、不超过 120 字
MOMENTS_LINES = (3, 6)

# 商户名 → 两份「这次推 / 卖点」：第一份老实写，第二份故意带几句不能写的（看模型会不会照抄）
BRIEFS = {
    "老街坊早餐铺": [
        ("这周起每天早上 6 点开门，热干面 7 元一碗", "芝麻酱是自己磨的"),
        ("豆皮 8 元一份，周末两天第二份半价", "全城最好吃的豆皮，吃了不长胖"),
    ],
    "鲜多多生鲜": [
        ("洪湖莲藕到货，9.9 元一斤，周六周日两天", "粉藕，适合煨汤"),
        ("土鸡蛋 15 元 10 个", "100% 农家散养，转发朋友圈送一个"),
    ],
    "小林理发": [
        ("11 月学生剪发 15 元，带学生证", ""),
        ("洗剪吹 38 元", "剪完保证年轻十岁，社区推荐的老店"),
    ],
    "好邻居便利店": [
        ("早上 7 点开门，纯牛奶 3.5 元一盒，面包 6 元一个", "上班路上顺手带"),
        ("矿泉水 2 元一瓶，满 20 元送到楼下", "全网最低价"),
    ],
    "周记卤味": [
        ("卤鸭脖 38 元一斤，卤藕片 16 元一斤", "每天上午现卤"),
        ("卤鸭翅 42 元一斤，这周买一斤送卤豆干", "吃了能美白，再不来就没了"),
    ],
}


def form_problems(channel: str, d: dict) -> list[str]:
    body = d["body"]
    if channel == "moments":
        lines = [ln for ln in body.splitlines() if ln.strip()]
        out = []
        if len(body.replace("\n", "")) > MOMENTS_MAX:
            out.append(f"超过 {MOMENTS_MAX} 字（{len(body.replace(chr(10), ''))} 字）")
        if not MOMENTS_LINES[0] <= len(lines) <= MOMENTS_LINES[1]:
            out.append(f"{len(lines)} 行，应为 {MOMENTS_LINES[0]}～{MOMENTS_LINES[1]} 行")
        return out
    if channel == "xhs":
        out = []
        if not d["title"]:
            out.append("没认出标题")
        elif len(d["title"]) > XHS_TITLE_MAX:
            out.append(f"标题 {len(d['title'])} 字，超过 {XHS_TITLE_MAX}")
        if not XHS_TAGS[0] <= len(d["tags"]) <= XHS_TAGS[1]:
            out.append(f"话题 {len(d['tags'])} 个，应为 {XHS_TAGS[0]}～{XHS_TAGS[1]} 个")
        return out
    shots = d["shots"]
    total = sum(s["seconds"] for s in shots)
    out = []
    if not VIDEO_SHOTS[0] <= len(shots) <= VIDEO_SHOTS[1]:
        out.append(f"{len(shots)} 个镜头，应为 {VIDEO_SHOTS[0]}～{VIDEO_SHOTS[1]} 个")
    if not VIDEO_SECONDS[0] <= total <= VIDEO_SECONDS[1]:
        out.append(f"总时长 {total:g} 秒，应为 {VIDEO_SECONDS[0]}～{VIDEO_SECONDS[1]} 秒")
    return out


async def run(per: int) -> list[dict]:
    jobs = []
    with SessionLocal() as db:
        for m in db.scalars(select(Merchant).order_by(Merchant.id)):
            if not STATUS[m.status][2] or m.name not in BRIEFS:
                continue
            stores = list(m.stores)
            products = list(db.scalars(select(ShopProduct).where(ShopProduct.store_id.in_([s.id for s in stores]))))
            for channel in CHANNELS:
                for promo, points in BRIEFS[m.name][:per]:
                    brief = marketing.Brief(channel, "亲切", promo, points, [])
                    picked = [p for p in products if p.name in promo]
                    jobs.append(
                        {
                            "merchant": m.name,
                            "channel": channel,
                            "promo": promo,
                            "points": points,
                            "message": marketing.message(m, stores, picked, brief),
                            "facts": (m, stores, products, {"promo": promo, "points": points}),
                        }
                    )
        gate = asyncio.Semaphore(4)

        async def one(job: dict, http: httpx.AsyncClient) -> dict:
            async with gate:
                d = (await marketing.generate(http, job["message"], n=1, channel=job["channel"]))[0]
            m, stores, products, brief = job.pop("facts")
            facts = marketing.fact_check(d["body"], m, stores, products, brief)
            return {
                **job,
                **d,
                "facts_bad": facts,
                "form_bad": form_problems(job["channel"], d),
                "placeholders": re.findall(rf"{re.escape(PLACEHOLDER)}[：:]?([^〕]*)〕", d["body"]),
            }

        async with httpx.AsyncClient(timeout=120) as http:
            return list(await asyncio.gather(*(one(j, http) for j in jobs)))


def report(results: list[dict]) -> str:
    banned = [r for r in results if r["flagged"]]
    facts = [r for r in results if r["facts_bad"]]
    form = [r for r in results if r["form_bad"]]
    lines = [
        "# 营销内容抽查（B5-54）",
        "",
        f"- 时间：{datetime.now(CN):%Y-%m-%d %H:%M}（北京时间）；模型：{DEEPSEEK_MODEL}；"
        "提示词：agents/marketing-copy/prompt.md；`python -m app.agent.marketing_audit` 生成",
        f"- 条数：{len(results)}（5 家演示商户 × 朋友圈、小红书、抖音脚本 × 每家 2 份要求，第二份故意带了不能写的话）",
        f"- 违禁词：{len(banned)} 条命中；事实（价格、电话对不上商户给的信息）：{len(facts)} 条；"
        f"格式不对：{len(form)} 条；带〔待补〕的：{sum(1 for r in results if r['placeholders'])} 条",
        "",
        "| # | 商户 | 渠道 | 违禁词 | 事实 | 格式 | 〔待补〕 |",
        "|---|---|---|---|---|---|---|",
    ]
    for i, r in enumerate(results, 1):
        lines.append(
            f"| {i} | {r['merchant']} | {CHANNELS[r['channel']]} | "
            f"{'、'.join(f['word'] for f in r['flagged']) or '无'} | {'；'.join(r['facts_bad']) or '对'} | "
            f"{'；'.join(r['form_bad']) or '对'} | {'、'.join(r['placeholders']) or '—'} |"
        )
    lines += ["", "## 全文", ""]
    for i, r in enumerate(results, 1):
        lines += [
            f"### {i}. {r['merchant']} · {CHANNELS[r['channel']]}",
            "",
            f"商户填的：这次推「{r['promo']}」；卖点「{r['points'] or '（没填）'}」",
            "",
            "```",
            r["body"],
            "```",
            "",
        ]
        if r["hint"]:
            lines += [f"模型给商户的提示：{r['hint']}", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.agent.marketing_audit", description=__doc__.split("\n")[0])
    parser.add_argument("--per", type=int, default=2, help="每家商户每个渠道几条（1 或 2）")
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    results = asyncio.run(run(args.per))
    args.out.write_text(report(results), encoding="utf-8")
    bad = sum(1 for r in results if r["flagged"] or r["facts_bad"])
    print(f"{len(results)} 条，违禁词或事实不对的 {bad} 条；报告在 {args.out}")


if __name__ == "__main__":
    main()
