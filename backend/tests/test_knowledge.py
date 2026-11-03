"""知识库：写入、召回、重排序。百炼接口用 httpx.MockTransport 模拟，不连外网。

假嵌入 = 按字计数的 1024 维向量（同一个字落在同一维），所以字面越像，余弦相似度越高；
假重排序 = 问题和条目共有的字数。足够检验流程：写入是否整库替换、召回是否按相似度、重排序结果是否按它的顺序返回。
"""

import json
import os
from pathlib import Path

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.agent import knowledge
from app.agent.knowledge import embed, recall, replace_collection, search
from app.db import SessionLocal
from app.models.knowledge import EMBEDDING_DIM, KnowledgeChunk

SAMPLE = [
    json.loads(line)
    for line in (Path(__file__).parent / "data" / "knowledge_sample.jsonl").read_text(encoding="utf-8").splitlines()
]


def fake_vector(text: str) -> list[float]:
    vector = [0.0] * EMBEDDING_DIM
    for ch in text:
        vector[ord(ch) % EMBEDDING_DIM] += 1.0
    return vector


def fake_dashscope(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    if request.url.path.endswith("/embeddings"):
        assert len(body["input"]) <= knowledge.EMBED_BATCH and body["dimensions"] == EMBEDDING_DIM
        data = [{"index": i, "embedding": fake_vector(t)} for i, t in enumerate(body["input"])]
        return httpx.Response(200, json={"data": list(reversed(data))})  # 故意乱序，检验按 index 还原
    query, docs = body["input"]["query"], body["input"]["documents"]
    scored = sorted(((len(set(query) & set(d)) / len(set(query)), i) for i, d in enumerate(docs)), reverse=True)
    results = [{"index": i, "relevance_score": s} for s, i in scored[: body["parameters"]["top_n"]]]
    return httpx.Response(200, json={"output": {"results": results}})


@pytest.fixture
def http(monkeypatch):
    monkeypatch.setattr(knowledge, "DASHSCOPE_API_KEY", "test-key")
    with httpx.Client(transport=httpx.MockTransport(fake_dashscope), base_url="http://test") as client:
        yield client


def test_embed_batches_and_keeps_order(http):
    texts = [f"第{i}条" for i in range(23)]
    assert embed(http, texts) == [fake_vector(t) for t in texts]


def test_missing_key_is_error(monkeypatch, http):
    monkeypatch.setattr(knowledge, "DASHSCOPE_API_KEY", "")
    with pytest.raises(RuntimeError, match="DASHSCOPE_API_KEY"):
        embed(http, ["x"])


def check_load_and_search(db: Session, http: httpx.Client) -> None:
    assert replace_collection(db, http, "test", SAMPLE) == len(SAMPLE)
    assert replace_collection(db, http, "test", SAMPLE) == len(SAMPLE)  # 再写一次是整库替换，不会翻倍
    assert db.query(KnowledgeChunk).filter_by(collection="test").count() == len(SAMPLE)

    top = recall(db, "test", fake_vector("小区停水怎么办"), 3)
    assert top[0].title == "小区停水怎么办"

    hits = search(db, http, "test", "燃气有异味怎么办", top_n=2)
    assert len(hits) == 2
    assert hits[0].chunk.title == "燃气有异味"
    assert hits[0].score >= hits[1].score
    assert search(db, http, "没有这个库", "停水") == []


def test_load_and_search_sqlite(http):
    with SessionLocal() as db:
        check_load_and_search(db, http)
        db.execute(KnowledgeChunk.__table__.delete())
        db.commit()


@pytest.mark.skipif(
    not os.getenv("PG_TEST_URL"), reason="只在 CI 的 backend-migrate-pg（带 pgvector 的 PostgreSQL）里跑"
)
def test_load_and_search_postgres(http):
    engine = create_engine(os.environ["PG_TEST_URL"])
    with Session(engine) as db:
        check_load_and_search(db, http)
        stored = db.scalars(select(KnowledgeChunk).limit(1)).one()
        assert len(stored.embedding) == EMBEDDING_DIM
        db.execute(KnowledgeChunk.__table__.delete())
        db.commit()
