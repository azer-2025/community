"""多模态模型调用记录 ai_call（A1-47）

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-04 09:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ai_call",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("at", sa.DateTime(), nullable=False),
        sa.Column("capability", sa.String(length=20), nullable=False),
        sa.Column("model", sa.String(length=40), nullable=False),
        sa.Column("caller", sa.String(length=40), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("error", sa.String(length=300), nullable=True),
        sa.Column("elapsed_ms", sa.Integer(), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("images", sa.Integer(), nullable=False),
        sa.Column("seconds", sa.Float(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ai_call")),
    )
    with op.batch_alter_table("ai_call", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_ai_call_at"), ["at"], unique=False)
        batch_op.create_index(batch_op.f("ix_ai_call_model"), ["model"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("ai_call", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_ai_call_model"))
        batch_op.drop_index(batch_op.f("ix_ai_call_at"))

    op.drop_table("ai_call")
