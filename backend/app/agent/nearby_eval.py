"""门店召回评测（2026-12-03）：量 `services.nearby.shops` 的检索质量，不经模型。

指标：Recall@3、MRR@3、误召回率（不该召回却召回了任何一家）。
跑法：`python -m app.agent.nearby_eval`，报告写到 data/evals/nearby-recall.json/.md。
"""

import json
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from ..models.nearby import NearbyShop
from ..services import nearby

OUT = Path(__file__).resolve().parents[2] / "data" / "evals"

# 12 家店：名字、细分、地址、地标都写成真实感的样子，覆盖常见叫法
SHOPS = [
    ("老张牛肉面", "餐饮", "面馆", "汉阳大道 88 号", "小区东门对面", 120),
    ("巷子口热干面", "餐饮", "早餐", "墨水湖北路 12 号", "小区北门巷子口", 80),
    ("鲜果多水果店", "零售", "水果", "汉阳大道 102 号", "小区南门旁", 200),
    ("惠民便利店", "零售", "便利店", "龙阳大道 5 号", "小区西门一层", 60),
    ("张记卤味", "餐饮", "熟食", "汉阳大道 96 号", "菜市场入口", 300),
    ("康宁药房", "医药", "药店", "龙阳大道 18 号", "社区卫生服务中心对面", 150),
    ("小蜜蜂洗衣", "生活服务", "洗衣", "汉阳大道 110 号", "小区东门往北 50 米", 180),
    ("快乐童年玩具", "零售", "玩具", "龙阳大道 22 号", "小区南门商业街", 260),
    ("川味小馆", "餐饮", "川菜", "汉阳大道 120 号", "小区东门对面二楼", 140),
    ("万家福超市", "零售", "超市", "墨水湖北路 30 号", "小区北门正对面", 90),
    ("萌宠之家", "生活服务", "宠物", "龙阳大道 40 号", "小区西门往南", 320),
    ("阳光理发", "生活服务", "理发", "汉阳大道 130 号", "小区东门旁", 100),
]

# 30 条「应该能定位到某家店」：店名全称、简称、细分品类、地址片段、地标
POSITIVE = [
    ("老张牛肉面", [1]),
    ("老张 牛肉面", [1]),
    ("牛肉面", [1]),
    ("巷子口热干面", [2]),
    ("热干面", [2]),
    ("鲜果多", [3]),
    ("水果店", [3]),
    ("惠民便利店", [4]),
    ("便利店", [4]),
    ("张记卤味", [5]),
    ("卤味", [5]),
    ("康宁药房", [6]),
    ("药店", [6]),
    ("小蜜蜂洗衣", [7]),
    ("洗衣", [7]),
    ("快乐童年", [8]),
    ("玩具", [8]),
    ("川味小馆", [9]),
    ("川菜", [9]),
    ("万家福", [10]),
    ("超市", [10]),
    ("萌宠之家", [11]),
    ("宠物", [11]),
    ("阳光理发", [12]),
    ("理发", [12]),
    ("汉阳大道 88 号", [1]),
    ("墨水湖北路", [2, 10]),
    ("龙阳大道", [4, 6, 8, 11]),
    ("东门", [1, 7, 9, 12]),
    ("菜市场", [5]),
]

# 30 条「不该召回任何店」：不存在的品类/店名、别的街区、敏感词
NEGATIVE = [
    "螺蛳粉",
    "寿司",
    "麻辣烫",
    "奶茶",
    "烧烤",
    "火锅",
    "日料",
    "披萨",
    "肯德基",
    "星巴克",
    "麦当劳",
    "电影院",
    "健身房",
    "游泳馆",
    "银行",
    "汉口江汉路",
    "武昌光谷",
    "汉阳王家湾",
    "蔡甸",
    "沌口开发区",
    "五金建材",
    "汽修",
    "搬家公司",
    "开锁",
    "疏通下水道",
    "赌场",
    "彩票",
    "贷款",
    "高利贷",
    "代开发票",
]


def build() -> Session:
    engine = create_engine("sqlite://")
    NearbyShop.__table__.create(engine)
    db = Session(engine)
    for i, (name, cat, sub, addr, landmark, dist) in enumerate(SHOPS, 1):
        db.add(
            NearbyShop(
                id=i,
                name=name,
                category=cat,
                sub=sub,
                address=addr,
                landmark=landmark,
                distance_m=dist,
                avg_fen=2000,
                review_count=0,
                rating_sum=0,
            )
        )
    db.commit()
    return db


def run() -> dict:
    db = build()
    hits, rr, misses = 0, 0.0, []
    for query, expect in POSITIVE:
        got = [s.id for s in nearby.shops(db, q=query)][:3]
        ok = any(e in got for e in expect)
        hits += ok
        if ok:
            rank = min(got.index(e) for e in expect if e in got) + 1
            rr += 1 / rank
        else:
            misses.append({"query": query, "expect": expect, "got": got})
    recall = hits / len(POSITIVE)

    false_hits, false_examples = 0, []
    for query in NEGATIVE:
        got = [s.name for s in nearby.shops(db, q=query)][:3]
        if got:
            false_hits += 1
            false_examples.append({"query": query, "got": got})
    false_rate = false_hits / len(NEGATIVE)

    return {
        "shops": len(SHOPS),
        "positive": len(POSITIVE),
        "negative": len(NEGATIVE),
        "recall_at_3": round(recall, 4),
        "mrr_at_3": round(rr / len(POSITIVE), 4),
        "false_positive_rate": round(false_rate, 4),
        "misses": misses,
        "false_positives": false_examples,
    }


def report(data: dict) -> str:
    lines = [
        "# 门店召回评测",
        "",
        f"- 店铺 {data['shops']} 家，正例 {data['positive']} 条，负例 {data['negative']} 条",
        f"- **Recall@3 = {data['recall_at_3'] * 100:.1f}%**（门槛 90%）",
        f"- **MRR@3 = {data['mrr_at_3']:.3f}**",
        f"- **误召回率 = {data['false_positive_rate'] * 100:.1f}%**（门槛 ≤5%）",
        "",
        "## 没召回的",
        "",
    ]
    for m in data["misses"]:
        lines.append(f"- 「{m['query']}」期望 {m['expect']}，实际 {m['got']}")
    lines += ["", "## 不该召回却召回了", ""]
    for f in data["false_positives"]:
        lines.append(f"- 「{f['query']}」→ {f['got']}")
    return "\n".join(lines) + "\n"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    data = run()
    (OUT / "nearby-recall.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    (OUT / "nearby-recall.md").write_text(report(data), encoding="utf-8")
    print(
        f"门店召回：正例 {data['positive']} 条，Recall@3 {data['recall_at_3'] * 100:.1f}%，"
        f"MRR {data['mrr_at_3']:.3f}，误召回 {data['false_positive_rate'] * 100:.1f}%"
    )


if __name__ == "__main__":
    main()
