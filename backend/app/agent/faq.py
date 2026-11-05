"""物业 FAQ：解析、入库、检索、召回测试（B2-24～B2-26）。FAQ 写在 agents/knowledge/*.md，格式见该目录 README.md。

在 backend/ 下（入库、召回要 DASHSCOPE_API_KEY）：

    python -m app.agent.faq check     # 只解析、检查格式，列出各类条数，不连外网
    python -m app.agent.faq load      # 「已有依据」的条目整库替换写入知识库 faq
    python -m app.agent.faq search "楼道能放鞋柜吗"
    python -m app.agent.faq recall    # 召回测试：agents/knowledge/recall.toml，结果写到 data/evals/faq-recall.json

入库按问答对分段：一条 FAQ 一段，标题是「编号 标准问法」，正文是相似问法加答案，出处原样带上。
「待物业确认」的条目不写入 faq（README.md「〔待确认〕标记」）；召回测试为了覆盖全部问法，
把全部条目写进一个内存里的临时库测，不碰正式库。
"""

import argparse
import json
import re
import tomllib
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from ..config import AGENTS_DIR, BASE_DIR
from ..db import Base, SessionLocal
from ..models.knowledge import KnowledgeChunk
from ..schema import ensure_up_to_date
from .knowledge import Hit, replace_collection, search

KNOWLEDGE_DIR = AGENTS_DIR / "knowledge"
COLLECTION = "faq"
PREFIXES = {"fees.md": "FEE", "services.md": "SVC", "management.md": "MGT"}
STATUSES = ("已有依据", "待物业确认")
PENDING_MARK = "〔待确认"

# 检索参数（B2-26 召回调优定的，调优记录见 agents/knowledge/recall.md）
TOP_N = 3  # 交给智能体的条数
MIN_SCORE = 0.38  # 重排序相关度低于它的不交给智能体，当作「没有查到」

HEAD = re.compile(r"### ([A-Z]+)-(\d{2}) (\S.*)")
FIELD = re.compile(r"- (相似问法|出处|状态)：(.+)")


@dataclass(frozen=True)
class Faq:
    code: str  # 如 MGT-01
    question: str  # 标准问法
    similar: tuple[str, ...]
    source: str
    status: str
    answer: str

    @property
    def confirmed(self) -> bool:
        return self.status == "已有依据"


def parse_file(path: Path) -> list[Faq]:
    """解析一个 FAQ 文件。格式不对直接报错，指出是哪一条。"""
    prefix = PREFIXES.get(path.name)
    if prefix is None:
        raise ValueError(f"{path.name}：不认识的 FAQ 文件，编号前缀要在 faq.PREFIXES 里登记")
    blocks = re.split(r"\n(?=### )", path.read_text(encoding="utf-8"))
    entries = []
    for block in blocks[1:]:
        lines = block.strip().split("\n")
        head = HEAD.fullmatch(lines[0].strip())
        if not head:
            raise ValueError(f"{path.name}：标题行应为「### {prefix}-两位数字 标准问法」：{lines[0]}")
        code = f"{head.group(1)}-{head.group(2)}"
        if head.group(1) != prefix:
            raise ValueError(f"{path.name} 的 {code}：这个文件的编号前缀应为 {prefix}")
        fields: dict[str, str] = {}
        rest = 1
        while rest < len(lines) and (found := FIELD.fullmatch(lines[rest].strip())):
            fields[found.group(1)] = found.group(2).strip()
            rest += 1
        missing = {"相似问法", "出处", "状态"} - set(fields)
        if missing:
            raise ValueError(f"{path.name} 的 {code} 缺少：{'、'.join(sorted(missing))}")
        status = fields["状态"]
        if status not in STATUSES:
            raise ValueError(f"{path.name} 的 {code}：状态只能是 {' / '.join(STATUSES)}，现在是「{status}」")
        answer = "\n".join(line for line in lines[rest:] if not line.startswith("## ")).strip()
        if not answer:
            raise ValueError(f"{path.name} 的 {code} 没有答案")
        if PENDING_MARK in block and status != "待物业确认":
            raise ValueError(f"{path.name} 的 {code} 含〔待确认〕，状态必须是「待物业确认」")
        similar = tuple(s.strip() for s in fields["相似问法"].split("；") if s.strip())
        entries.append(Faq(code, head.group(3).strip(), similar, fields["出处"], status, answer))
    return entries


def load_all(folder: Path = KNOWLEDGE_DIR) -> list[Faq]:
    """全部 FAQ 文件里的条目，编号不能重复。"""
    entries = [faq for name in PREFIXES for faq in parse_file(folder / name)]
    codes = [faq.code for faq in entries]
    duplicated = sorted({code for code in codes if codes.count(code) > 1})
    if duplicated:
        raise ValueError(f"FAQ 编号重复：{'、'.join(duplicated)}")
    return entries


def to_item(faq: Faq) -> dict[str, str]:
    """一条 FAQ → 知识库的一段（title、content、source）。相似问法放进正文，参与嵌入和重排序。"""
    return {
        "title": f"{faq.code} {faq.question}",
        "content": f"相似问法：{'；'.join(faq.similar)}\n{faq.answer}",
        "source": faq.source,
    }


def code_of(chunk: KnowledgeChunk) -> str:
    return chunk.title.split(" ", 1)[0]


def search_faq(db: Session, http: httpx.Client, query: str, collection: str = COLLECTION) -> list[Hit]:
    """物业客服的检索：向量召回 → 重排序取 TOP_N 条 → 去掉相关度低于 MIN_SCORE 的。"""
    hits = search(db, http, collection, query, top_n=TOP_N)
    return [hit for hit in hits if hit.score >= MIN_SCORE]


def memory_db() -> Session:
    """内存里的临时知识库（召回测试、评测用），不碰正式库。评测时工具在别的线程里查，所以连接允许跨线程共用。"""
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine, tables=[KnowledgeChunk.__table__])
    return Session(engine)


def recall_test(http: httpx.Client, entries: Sequence[Faq], cases: Sequence[dict]) -> list[dict]:
    """全部条目写进内存里的临时库，逐题检索。每题记下能答的编号、返回的编号和相关度、命中的排第几。"""
    results = []
    with memory_db() as db:
        replace_collection(db, http, COLLECTION, [to_item(faq) for faq in entries])
        for case in cases:
            hits = search_faq(db, http, case["question"])
            got = [code_of(hit.chunk) for hit in hits]
            expected = case["faq"]
            ranks = [got.index(code) + 1 for code in expected if code in got]
            results.append(
                {
                    "question": case["question"],
                    "expected": expected,
                    "got": [{"code": code, "score": round(hit.score, 3)} for code, hit in zip(got, hits, strict=True)],
                    "rank": min(ranks) if ranks else None,
                    "passed": bool(ranks) if expected else not got,
                }
            )
    return results


def load_recall_cases(path: Path = KNOWLEDGE_DIR / "recall.toml") -> list[dict]:
    return tomllib.loads(path.read_text(encoding="utf-8"))["case"]


def recall_summary(results: Sequence[dict]) -> str:
    positive = [r for r in results if r["expected"]]
    negative = [r for r in results if not r["expected"]]
    first = sum(1 for r in positive if r["rank"] == 1)
    hit = sum(1 for r in positive if r["passed"])
    lines = [
        f"有答案的 {len(positive)} 题：前 {TOP_N} 条命中 {hit} 题（{hit / len(positive):.0%}），"
        f"排第一 {first} 题（{first / len(positive):.0%}）",
    ]
    if negative:
        clean = sum(1 for r in negative if r["passed"])
        lines.append(f"知识库里没有答案的 {len(negative)} 题：{clean} 题什么都没返回（{clean / len(negative):.0%}）")
    for r in results:
        if not r["passed"]:
            got = "、".join(f"{g['code']}({g['score']})" for g in r["got"]) or "无"
            lines.append(f"  没通过：{r['question']}  期望 {'、'.join(r['expected']) or '无'}，返回 {got}")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.agent.faq", description="物业 FAQ：检查、入库、检索、召回测试")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("check", help="解析、检查格式")
    sub.add_parser("load", help="「已有依据」的条目整库替换写入知识库 faq")
    find = sub.add_parser("search", help="在知识库 faq 里检索")
    find.add_argument("query")
    test = sub.add_parser("recall", help="召回测试")
    test.add_argument("--out", type=Path, default=BASE_DIR / "data" / "evals" / "faq-recall.json")
    args = parser.parse_args()

    entries = load_all()
    if args.command == "check":
        for name, prefix in PREFIXES.items():
            mine = [faq for faq in entries if faq.code.startswith(prefix)]
            print(f"{name}：{len(mine)} 条，已有依据 {sum(faq.confirmed for faq in mine)} 条")
        return
    with httpx.Client(timeout=30) as http:
        if args.command == "recall":
            results = recall_test(http, entries, load_recall_cases())
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
            print(recall_summary(results))
            print(f"结果在 {args.out}")
            return
        ensure_up_to_date()
        with SessionLocal() as db:
            if args.command == "load":
                items = [to_item(faq) for faq in entries if faq.confirmed]
                print(f"已写入 {replace_collection(db, http, COLLECTION, items)} 条到知识库 {COLLECTION}")
                return
            hits = search_faq(db, http, args.query)
            if not hits:
                print("没有查到")
            for rank, hit in enumerate(hits, 1):
                print(f"{rank}. [{hit.score:.2f}] {hit.chunk.title}（出处：{hit.chunk.source}）")


if __name__ == "__main__":
    main()
