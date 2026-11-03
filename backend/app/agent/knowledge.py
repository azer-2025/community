"""知识库检索（D-013、D-010）：百炼 text-embedding-v4 向量召回 → qwen3-rerank 重排序。

- PostgreSQL：向量存 pgvector，召回用余弦距离（`<=>`）在库里排序。
- 本地 SQLite：没有 pgvector，取出该知识库全部条目在内存里算余弦相似度（只适合开发时几百条的量）。
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import httpx
from sqlalchemy import Float, delete, select
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY, DASHSCOPE_BASE_URL, EMBEDDING_MODEL, RERANK_MODEL
from ..models.knowledge import EMBEDDING_DIM, KnowledgeChunk

EMBED_BATCH = 10  # text-embedding-v4 每次最多 10 条


def _headers() -> dict[str, str]:
    if not DASHSCOPE_API_KEY:
        raise RuntimeError("未设置环境变量 DASHSCOPE_API_KEY（密钥不进仓库，见 docs/environments.md）")
    return {"Authorization": f"Bearer {DASHSCOPE_API_KEY}"}


def embed(http: httpx.Client, texts: Sequence[str]) -> list[list[float]]:
    """文本 → 1024 维向量（百炼 OpenAI 兼容接口）。"""
    vectors: list[list[float]] = []
    for start in range(0, len(texts), EMBED_BATCH):
        response = http.post(
            f"{DASHSCOPE_BASE_URL}/compatible-mode/v1/embeddings",
            headers=_headers(),
            json={
                "model": EMBEDDING_MODEL,
                "input": list(texts[start : start + EMBED_BATCH]),
                "dimensions": EMBEDDING_DIM,
                "encoding_format": "float",
            },
        )
        response.raise_for_status()
        vectors += [item["embedding"] for item in sorted(response.json()["data"], key=lambda d: d["index"])]
    return vectors


def rerank(http: httpx.Client, query: str, documents: Sequence[str], top_n: int) -> list[tuple[int, float]]:
    """按与问题的相关度重排 → [(原下标, 相关度)]，相关度高的在前。"""
    response = http.post(
        f"{DASHSCOPE_BASE_URL}/api/v1/services/rerank/text-rerank/text-rerank",
        headers=_headers(),
        json={
            "model": RERANK_MODEL,
            "input": {"query": query, "documents": list(documents)},
            "parameters": {"top_n": top_n},
        },
    )
    response.raise_for_status()
    return [(r["index"], r["relevance_score"]) for r in response.json()["output"]["results"]]


def chunk_text(chunk: Any) -> str:
    """参与嵌入和重排序的文字：标题 + 正文。"""
    return f"{chunk['title']}\n{chunk['content']}" if isinstance(chunk, dict) else f"{chunk.title}\n{chunk.content}"


def replace_collection(db: Session, http: httpx.Client, collection: str, items: Sequence[dict[str, str]]) -> int:
    """整库替换：删掉该知识库原有条目，按 items（title、content、source）重新嵌入写入。重复执行结果相同。"""
    vectors = embed(http, [chunk_text(item) for item in items])
    db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.collection == collection))
    db.add_all(
        KnowledgeChunk(collection=collection, title=i["title"], content=i["content"], source=i["source"], embedding=v)
        for i, v in zip(items, vectors, strict=True)
    )
    db.commit()
    return len(items)


def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    return dot / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))


def recall(db: Session, collection: str, vector: list[float], limit: int) -> list[KnowledgeChunk]:
    """向量召回：余弦相似度最高的 limit 条。"""
    if db.get_bind().dialect.name == "postgresql":
        distance = KnowledgeChunk.embedding.op("<=>", return_type=Float)(vector)
        query = select(KnowledgeChunk).where(KnowledgeChunk.collection == collection).order_by(distance).limit(limit)
        return list(db.scalars(query))
    chunks = db.scalars(select(KnowledgeChunk).where(KnowledgeChunk.collection == collection))
    return sorted(chunks, key=lambda c: _cosine(c.embedding, vector), reverse=True)[:limit]


@dataclass
class Hit:
    chunk: KnowledgeChunk
    score: float  # 重排序相关度，0–1，越高越相关


def search(
    db: Session, http: httpx.Client, collection: str, query: str, top_n: int = 5, recall_n: int = 20
) -> list[Hit]:
    """检索：向量召回 recall_n 条 → 重排序取 top_n 条。"""
    candidates = recall(db, collection, embed(http, [query])[0], recall_n)
    if not candidates:
        return []
    ranked = rerank(http, query, [chunk_text(c) for c in candidates], min(top_n, len(candidates)))
    return [Hit(candidates[index], score) for index, score in ranked]
