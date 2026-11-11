"""配伍知识（A3-38、A3-39，规则见 docs/rules/medication.md「配伍提醒」，范围见 D-108）。

知识在 agents/medication/interactions.toml：药按组列药名，pair 写哪两组一起吃可能怎样。两处用：
- 加药时两两对（`clashes`）：新药和在吃的药，药名里含某组的药名就算这组的药，a 组、b 组各对上一个就提示。
  不走模型、不要密钥，同一个药名永远是同一个结果。
- 写进知识库 medication（`load`），管家和居民问「这两个药能一起吃吗」时检索（`search_interactions`）。

在 backend/ 下（load、search、eval 要 DASHSCOPE_API_KEY，数据库先迁移）：

    python -m app.agent.medication load       # 整库替换写入知识库 medication
    python -m app.agent.medication search "阿司匹林和布洛芬能一起吃吗"
    python -m app.agent.medication eval --out ../agents/evals/reports/medication-interactions.md
"""

import argparse
import tomllib
import unicodedata
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from ..config import AGENTS_DIR
from ..db import SessionLocal
from ..rules import medication as rules
from ..schema import ensure_up_to_date
from .knowledge import Hit, replace_collection, search

COLLECTION = "medication"
DATA = AGENTS_DIR / "medication" / "interactions.toml"
EVAL = AGENTS_DIR / "evals" / "medication" / "interactions.toml"
ADVICE = "可能有冲突，先问医生或药师"


@dataclass(frozen=True)
class Group:
    key: str
    name: str
    drugs: tuple[str, ...]


@dataclass(frozen=True)
class Pair:
    id: str
    a: tuple[str, ...]
    b: tuple[str, ...]
    risk: str


@dataclass(frozen=True)
class Knowledge:
    reviewed: str  # 审核人和日期；空的是还没经医生或药师审核
    groups: dict[str, Group]
    pairs: tuple[Pair, ...]


def _key(text: str) -> str:
    """比药名前统一写法：全角转半角、去空白。"""
    return "".join(unicodedata.normalize("NFKC", text).split())


def parse(raw: dict) -> Knowledge:
    """读配伍知识并核对：组的键都存在、编号不重复、药名不空。不对就报错，不带着错的知识上线。"""
    groups = {k: Group(k, g["name"], tuple(_key(d) for d in g["drugs"])) for k, g in raw["group"].items() if g["drugs"]}
    if len(groups) != len(raw["group"]):
        raise ValueError("配伍知识里有组没写药名")
    pairs = tuple(Pair(p["id"], tuple(p["a"]), tuple(p["b"]), p["risk"]) for p in raw["pair"])
    ids = [p.id for p in pairs]
    if len(set(ids)) != len(ids):
        raise ValueError("配伍知识的编号有重复")
    for p in pairs:
        unknown = [k for k in (*p.a, *p.b) if k not in groups]
        if unknown:
            raise ValueError(f"配伍知识 {p.id} 用了不存在的组：{'、'.join(unknown)}")
    return Knowledge(raw.get("reviewed", ""), groups, pairs)


@cache
def knowledge(path: Path = DATA) -> Knowledge:
    return parse(tomllib.loads(path.read_text(encoding="utf-8")))


def groups_of(name: str, k: Knowledge) -> set[str]:
    """这个药名属于哪几组：药名里含有组里的某个药名就算。"""
    name = _key(name)
    return {g.key for g in k.groups.values() if any(d in name for d in g.drugs)}


def local(route: str) -> bool:
    """外用、滴眼这类不全身起作用的药不拿来比（规则「不拿来比的用法」）。"""
    return any(r in route for r in rules.LOCAL_ROUTES)


@dataclass(frozen=True)
class Clash:
    pair: str  # 配伍知识编号
    with_name: str  # 在吃的哪个药
    risk: str


def clashes(name: str, route: str, taking: list[tuple[str, str]], k: Knowledge | None = None) -> list[Clash]:
    """新药（药名、用法）和在吃的药（药名、用法）两两对，对上的配伍知识按编号排、一个在吃的药只报第一条。"""
    k = k or knowledge()
    if local(route):
        return []
    mine = groups_of(name, k)
    found: dict[str, Clash] = {}
    for other, other_route in taking:
        if local(other_route) or _key(other) == _key(name):
            continue
        theirs = groups_of(other, k)
        for p in k.pairs:
            hit = (mine & set(p.a) and theirs & set(p.b)) or (mine & set(p.b) and theirs & set(p.a))
            if hit and other not in found:
                found[other] = Clash(p.id, other, p.risk)
    return sorted(found.values(), key=lambda c: c.pair)


def to_item(p: Pair, k: Knowledge) -> dict[str, str]:
    """一条配伍知识 → 知识库的一段：两组的名字和药名都写进正文，问的时候说商品名也能检索到。"""

    def side(keys: tuple[str, ...]) -> str:
        return "、".join(f"{k.groups[g].name}（{'、'.join(k.groups[g].drugs)}）" for g in keys)

    a, b = side(p.a), side(p.b)
    together = f"两种{a}一起吃" if p.a == p.b else f"{a}和{b}一起吃"
    title = "、".join(k.groups[g].name for g in p.a) + " + " + "、".join(k.groups[g].name for g in p.b)
    reviewed = k.reviewed or "还没经卫生服务中心医生或药师审核"
    return {
        "title": f"{p.id} {title}",
        "content": f"{together}：{p.risk}{ADVICE}，不要自己停药、换药、改剂量。",
        "source": f"agents/medication/interactions.toml {p.id}（{reviewed}）",
    }


def load(db: Session, http: httpx.Client) -> int:
    k = knowledge()
    return replace_collection(db, http, COLLECTION, [to_item(p, k) for p in k.pairs])


def search_interactions(db: Session, http: httpx.Client, query: str) -> list[Hit]:
    return search(db, http, COLLECTION, query, top_n=rules.INTERACTION_TOP)


def pair_id(hit: Hit) -> str:
    return hit.chunk.title.split(" ", 1)[0]


def run_eval(db: Session, http: httpx.Client, path: Path = EVAL) -> list[dict]:
    """逐条检索评测问句，标准答案排进前 INTERACTION_TOP 条算命中。"""
    rows = []
    for case in tomllib.loads(path.read_text(encoding="utf-8"))["case"]:
        got = [pair_id(h) for h in search_interactions(db, http, case["q"])]
        rows.append({"q": case["q"], "expect": case["expect"], "got": got, "hit": case["expect"] in got})
    return rows


def report(rows: list[dict]) -> str:
    hits = sum(r["hit"] for r in rows)
    k = knowledge()
    lines = [
        "# 配伍知识检索评测报告",
        "",
        f"- 知识：`agents/medication/interactions.toml` {len(k.pairs)} 条（{k.reviewed or '还没经医生或药师审核'}）",
        f"- 问句：`agents/evals/medication/interactions.toml` {len(rows)} 句",
        f"- 命中：{hits} / {len(rows)} = {hits * 100 // len(rows)}%"
        f"（标准答案排进前 {rules.INTERACTION_TOP} 条算命中，目标 ≥ {rules.INTERACTION_HIT_PERCENT}%）",
        "",
        "| 问句 | 标准答案 | 检索到（按相关度） | 命中 |",
        "|---|---|---|---|",
    ]
    lines += [f"| {r['q']} | {r['expect']} | {'、'.join(r['got'])} | {'✓' if r['hit'] else '✗'} |" for r in rows]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.agent.medication", description="配伍知识入库、检索、评测")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("load", help="整库替换写入知识库 medication")
    find = sub.add_parser("search", help="检索")
    find.add_argument("query")
    ev = sub.add_parser("eval", help="检索评测")
    ev.add_argument("--out", type=Path, help="报告写到这个文件")
    args = parser.parse_args()

    ensure_up_to_date()
    with SessionLocal() as db, httpx.Client(timeout=30) as http:
        if args.command == "load":
            print(f"已写入 {load(db, http)} 条到知识库 {COLLECTION}")
        elif args.command == "search":
            for h in search_interactions(db, http, args.query):
                print(f"{h.score:.3f} {h.chunk.title}\n      {h.chunk.content}")
        else:
            text = report(run_eval(db, http))
            if args.out:
                args.out.write_text(text, encoding="utf-8", newline="\n")
            print(text)


if __name__ == "__main__":
    main()
