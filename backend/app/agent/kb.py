"""命令行管理知识库（A1-30 的验收工具）。在 backend/ 下：

    python -m app.agent.kb load tests/data/knowledge_sample.jsonl --collection demo   # 整库替换写入
    python -m app.agent.kb search "家里停水了怎么办" --collection demo                  # 检索

jsonl 每行一条：{"title": "...", "content": "...", "source": "出处"}。需要环境变量 DASHSCOPE_API_KEY。
"""

import argparse
import json
from pathlib import Path

import httpx

from ..db import SessionLocal
from ..schema import ensure_up_to_date
from .knowledge import replace_collection, search


def main() -> None:
    parser = argparse.ArgumentParser(description="知识库：写入、检索")
    sub = parser.add_subparsers(dest="command", required=True)
    load = sub.add_parser("load", help="从 jsonl 整库替换写入")
    load.add_argument("file", type=Path)
    find = sub.add_parser("search", help="检索")
    find.add_argument("query")
    find.add_argument("--top", type=int, default=5)
    for p in (load, find):
        p.add_argument("--collection", required=True, help="知识库名，如 faq")
    args = parser.parse_args()

    ensure_up_to_date()
    with SessionLocal() as db, httpx.Client(timeout=30) as http:
        if args.command == "load":
            lines = args.file.read_text(encoding="utf-8").splitlines()
            items = [json.loads(line) for line in lines if line.strip()]
            print(f"已写入 {replace_collection(db, http, args.collection, items)} 条到知识库 {args.collection}")
            return
        hits = search(db, http, args.collection, args.query, top_n=args.top)
        if not hits:
            print("没有检索到条目")
        for rank, hit in enumerate(hits, 1):
            print(f"{rank}. [{hit.score:.2f}] {hit.chunk.title}（出处：{hit.chunk.source}）")
            print(f"   {hit.chunk.content}")


if __name__ == "__main__":
    main()
