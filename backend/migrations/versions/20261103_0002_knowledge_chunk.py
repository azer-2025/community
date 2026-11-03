"""知识库表 knowledge_chunk；PostgreSQL 上先启用 pgvector 扩展（A1-30）

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-03 16:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import VECTOR

revision: str = "0002"
down_revision: str | Sequence[str] | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        # 需要带 pgvector 的 PostgreSQL 镜像（docker-compose.yml 的 pgvector/pgvector:pg16）
        op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table(
        "knowledge_chunk",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("collection", sa.String(length=40), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("embedding", sa.JSON().with_variant(VECTOR(1024), "postgresql"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_knowledge_chunk")),
    )
    op.create_index(op.f("ix_knowledge_chunk_collection"), "knowledge_chunk", ["collection"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_knowledge_chunk_collection"), table_name="knowledge_chunk")
    op.drop_table("knowledge_chunk")
    # 不删 vector 扩展：别的库对象可能也在用，留着无害
