"""知识库（A）。"""

from datetime import datetime

from pgvector.sqlalchemy import VECTOR
from sqlalchemy import JSON, DateTime, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow

# 知识库向量维度：百炼 text-embedding-v4 取 1024 维（D-010）。改维度要重建向量、写迁移。
EMBEDDING_DIM = 1024


class KnowledgeChunk(Base):
    """知识库条目（D-013）：智能体检索用。PostgreSQL 上向量存 pgvector 的 vector 列，本地 SQLite 存 JSON。"""

    __tablename__ = "knowledge_chunk"
    id: Mapped[int] = mapped_column(primary_key=True)
    collection: Mapped[str] = mapped_column(String(40), index=True)  # 哪个知识库，如 faq
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(200))  # 出处，答复里要能标出来
    embedding: Mapped[list[float]] = mapped_column(JSON().with_variant(VECTOR(EMBEDDING_DIM), "postgresql"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
