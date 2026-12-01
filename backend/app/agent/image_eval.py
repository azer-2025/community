"""营销配图准确率评测（D-237）：每样演示商品生成一张图，看**画的是不是那样东西**。

判分不靠人：生成完让看图模型**不带商品名**地说「图里最主要的是什么」（不带名字是为了不诱导它往对的方向猜），
再拿这句话和评测集的 `must` / `must_not` 做关键词判定。这样判的是「模型独立认出图里是什么」，
而不是「模型顺着名字说像」。原始回答都写进报告，可疑的可以人工复议。

跑法（要 DASHSCOPE_API_KEY，每组一张图 0.14 元 + 一次看图 0.0044 元）：

    cd backend
    python -m app.agent.image_eval --dry-run              # 只打印提示词，不花钱
    python -m app.agent.image_eval                        # 15 组，报告写 agents/evals/reports/marketing-images-accuracy.md
    python -m app.agent.image_eval --attempts 3           # 每组生成 3 次，看稳定性（成本 ×3）
    python -m app.agent.image_eval --only MI-001,MI-005   # 只跑指定的几组

对比用：改提示词、改 `PRODUCT_LOOKS`、换生成模型之前跑一次，改完再跑一次，看通过率有没有上去。
"""

import argparse
import tomllib
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

from ..ai import client as ai_client
from ..ai import image as ai_image
from ..ai import vision
from ..config import AGENTS_DIR
from ..db import SessionLocal
from ..rules.marketing import IMAGE_MODES
from ..services import marketing
from ..timeutil import CN

SET = AGENTS_DIR / "evals" / "marketing-images" / "products.toml"
OUT = AGENTS_DIR / "evals" / "reports" / "marketing-images-accuracy.md"

# 判分提示词：**不提商品名**，只让它认图。提了名字就等于把答案告诉它，量出来的是「会不会顺着说」。
JUDGE_PROMPT = (
    "只看这张图，不要猜用途。图里最主要的那样东西是什么？"
    "只说这样东西的名字（可以带一两个修饰词），不超过 15 个字，不要解释，不要换行。"
)


@dataclass
class Row:
    item: dict
    attempt: int
    said: str
    ok: bool
    prompt: str
    error: str = ""
    hits: list[str] = field(default_factory=list)


def load_items() -> list[dict]:
    return tomllib.loads(SET.read_text(encoding="utf-8"))["item"]


def judge(said: str, must: list[str], must_not: list[str]) -> tuple[bool, list[str]]:
    """关键词判定：命中 must 里的词算认对；命中 must_not 里的词直接算错（认成了别的东西）。"""
    said = said.strip()
    wrong = [w for w in must_not if w in said]
    if wrong:
        return False, wrong
    right = [w for w in must if w in said]
    return bool(right), right


def prompt_of(item: dict) -> str:
    """和商户端「配图」按钮走同一个函数，避免评测和线上是两套提示词。"""
    merchant = SimpleNamespace(category=item["category"])
    product = SimpleNamespace(name=item["product"])
    content = SimpleNamespace(channel="xhs")
    return marketing.image_prompt(merchant, [product], content)


def run(items: list[dict], attempts: int) -> list[Row]:
    rows: list[Row] = []
    with ai_client.new_http() as http, SessionLocal() as db:
        for item in items:
            prompt = prompt_of(item)
            for i in range(attempts):
                try:
                    result = ai_image.text_to_image(http, db, prompt, size="1080*1440", caller="image_eval")
                    data = ai_client.download(http, result.urls[0])
                    said = vision.describe_bytes(http, db, data, JUDGE_PROMPT, caller="image_eval").text
                except RuntimeError as e:  # 没配密钥、额度、内容审核
                    rows.append(Row(item, i + 1, "", False, prompt, error=str(e)[:120]))
                    continue
                ok, hits = judge(said, item["must"], item["must_not"])
                rows.append(Row(item, i + 1, said.strip(), ok, prompt, hits=hits))
    return rows


def report(rows: list[Row], attempts: int, cost: float) -> str:
    done = [r for r in rows if not r.error]
    passed = [r for r in done if r.ok]
    rate = len(passed) / len(done) if done else 0
    by_cat: dict[str, list[Row]] = {}
    for r in done:
        by_cat.setdefault(r.item["category"], []).append(r)
    lines = [
        "# 营销配图准确率评测报告（D-237）",
        "",
        f"- 时间：{datetime.now(CN):%Y-%m-%d %H:%M}（北京时间）；生成模型：{ai_image.TEXT_TO_IMAGE_MODEL}；"
        f"判分模型：{vision.VISION_MODEL}",
        f"- 生成提示词：`services/marketing.image_prompt`（和商户端点「配图」同一个函数）；"
        f"配图模式：`{marketing.image_mode()}`（可选 {'、'.join(IMAGE_MODES)}）",
        f"- 题数：{len(rows)}（{len(done)} 组出图成功，{len(rows) - len(done)} 组失败）；每题生成 {attempts} 次",
        f"- **画对率：{len(passed)} / {len(done)} = {rate:.0%}**",
        f"- 估算费用：{cost:.2f} 元（每次生成 0.14 元 + 每次判分 0.0044 元）",
        "",
        "## 按类别",
        "",
        "| 类别 | 次数 | 画对 | 画对率 |",
        "|---|---|---|---|",
    ]
    for cat, group in sorted(by_cat.items()):
        ok = sum(1 for r in group if r.ok)
        lines.append(f"| {cat} | {len(group)} | {ok} | {ok / len(group):.0%} |")
    lines += ["", "## 逐条", "", "| 题号 | 商品 | 第几次 | 看图模型认成 | 判定 |", "|---|---|---|---|---|"]
    for r in rows:
        if r.error:
            lines.append(f"| {r.item['id']} | {r.item['product']} | {r.attempt} | 生成失败：{r.error} | ❌ |")
            continue
        mark = "✅" if r.ok else "❌"
        lines.append(f"| {r.item['id']} | {r.item['product']} | {r.attempt} | {r.said or '（空）'} | {mark} |")
    wrong = [r for r in done if not r.ok]
    if wrong:
        lines += ["", "## 画错的（要看是不是提示词的问题）", ""]
        for r in wrong:
            hit = "、".join(r.hits) or "没命中任何关键词"
            lines.append(f"- **{r.item['id']} {r.item['product']}**：认成「{r.said}」（{hit}）")
            if r.item.get("note"):
                lines.append(f"  - 备注：{r.item['note']}")
    lines += [
        "",
        "## 怎么看这份报告",
        "",
        "- 画对率 ≥ 90% 才算达标；`must_not` 命中（认成了别的品类）比「认不出」更严重——说明提示词在误导模型。",
        "- 同一题多次之间结果不一样，说明提示词不稳定，要先固定提示词再看模型。",
        "- 报告里的「认成」是看图模型的独立判断，不是标准答案；判错的可以把原图捞出来人工复议。",
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="营销配图准确率评测（D-237）")
    parser.add_argument("--attempts", type=int, default=1, help="每组生成几次，默认 1")
    parser.add_argument("--only", default="", help="只跑这些题号，逗号分隔")
    parser.add_argument("--dry-run", action="store_true", help="只打印提示词，不调模型、不花钱")
    parser.add_argument("--out", type=Path, default=OUT, help="报告写到哪")
    args = parser.parse_args()

    items = load_items()
    if args.only:
        wanted = {x.strip() for x in args.only.split(",") if x.strip()}
        items = [i for i in items if i["id"] in wanted]
    if not items:
        raise SystemExit("没有要跑的题")

    if args.dry_run:
        for item in items:
            print(f"[{item['id']}] {item['product']}（{item['category']}）")
            print(f"  {prompt_of(item)}")
            print(f"  应当画成：{'、'.join(item['must'])}；不能画成：{'、'.join(item['must_not'])}")
        print(f"\n共 {len(items)} 组；真跑预计 {(0.14 + 0.0044) * len(items) * args.attempts:.2f} 元")
        return

    rows = run(items, max(1, args.attempts))
    cost = len(rows) * (0.14 + 0.0044)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(report(rows, args.attempts, cost), encoding="utf-8")
    done = [r for r in rows if not r.error]
    ok = sum(1 for r in done if r.ok)
    print(f"{len(rows)} 次，画对 {ok} 次（{ok / len(done):.0%}）；报告在 {args.out}" if done else "全部失败，看日志")


if __name__ == "__main__":
    main()
