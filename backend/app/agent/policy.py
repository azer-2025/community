"""政策入知识库（B2-40）：上架的政策整库写进知识库 policy，供惠民政策助手、政策申报助手检索。

一条政策一段：标题是「编号 名称」，正文是给谁、条件、标准、怎么办，出处是发文机关、文号和原文链接。
只写「上架」的（docs/rules/policy.md「状态」）；草稿、待核对、下架的不进知识库，重新写入时一并清掉。

在 backend/ 下（要 DASHSCOPE_API_KEY）；后台「政策库」页的「写入知识库」按钮做的是同一件事：

    python -m app.agent.policy load              # 上架的政策整库替换写入知识库 policy
    python -m app.agent.policy search "80岁老人有什么补贴"
"""

import argparse

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import SessionLocal
from ..models.policy import Policy
from ..rules.policy import PUBLISHED
from ..schema import ensure_up_to_date
from .knowledge import Hit, replace_collection, search

COLLECTION = "policy"
TOP_N = 5


def to_item(p: Policy) -> dict[str, str]:
    """一条政策 → 知识库的一段。条件原文、标准、材料、渠道都放进正文，参与嵌入和重排序。"""
    lines = [
        f"对象：{p.audience}；主题：{p.topic}；区域：{p.region}",
        f"一句话：{p.summary}",
        f"申请条件：{p.eligibility}",
    ]
    if p.exclusive:
        lines.append(f"不能同时享受：{p.exclusive}")
    lines.append(f"补贴标准：{p.benefit}" + (f"（{p.payout}）" if p.payout else ""))
    if p.time_limit:
        lines.append(f"办理时限：{p.time_limit}")
    period = f"{p.effective_from.isoformat()} 起" + (
        f"，{p.effective_to.isoformat()} 止" if p.effective_to else "，长期有效"
    )
    lines.append(f"有效期：{period}")
    if p.apply_from and p.apply_to:
        lines.append(f"申报时间：{p.apply_from.isoformat()} 至 {p.apply_to.isoformat()}")
    if p.materials:
        lines.append(
            "材料：" + "；".join(m.name + (f"（{m.needed_when}）" if m.needed_when else "") for m in p.materials)
        )
    if p.channels:
        lines.append(
            "办理渠道：" + "；".join(f"{c.mode} {c.name}" + (f" 电话 {c.phone}" if c.phone else "") for c in p.channels)
        )
    source = "，".join(x for x in (p.issuer, p.doc_no, p.url) if x)
    return {"title": f"{p.code} {p.name}", "content": "\n".join(lines), "source": source}


def published(db: Session) -> list[Policy]:
    return list(
        db.scalars(
            select(Policy)
            .where(Policy.status == PUBLISHED)
            .options(selectinload(Policy.materials), selectinload(Policy.channels))
            .order_by(Policy.code)
        )
    )


def load(db: Session, http: httpx.Client) -> int:
    """上架的政策整库替换写入知识库 policy，返回条数。没有上架的政策时清空知识库 policy。"""
    return replace_collection(db, http, COLLECTION, [to_item(p) for p in published(db)])


def search_policy(db: Session, http: httpx.Client, query: str) -> list[Hit]:
    return search(db, http, COLLECTION, query, top_n=TOP_N)


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.agent.policy", description="政策入知识库、检索")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("load", help="上架的政策整库替换写入知识库 policy")
    find = sub.add_parser("search", help="在知识库 policy 里检索")
    find.add_argument("query")
    args = parser.parse_args()
    ensure_up_to_date()
    with SessionLocal() as db, httpx.Client(timeout=60) as http:
        if args.command == "load":
            print(f"已写入知识库 {COLLECTION}：{load(db, http)} 条上架的政策")
            return
        for hit in search_policy(db, http, args.query):
            print(f"{hit.score:.3f}  {hit.chunk.title}  （{hit.chunk.source}）")


if __name__ == "__main__":
    main()
