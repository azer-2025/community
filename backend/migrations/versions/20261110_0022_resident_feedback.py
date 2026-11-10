"""居民意见反馈 resident_feedback（D-115：运营端从内部接口拉去处理）

Revision ID: 0022
Revises: 0021
Create Date: 2026-11-10 16:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | Sequence[str] | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "resident_feedback",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("entry", sa.String(length=12), nullable=False),
        sa.Column("tag", sa.String(length=12), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_resident_feedback_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_resident_feedback")),
    )
    with op.batch_alter_table("resident_feedback") as batch_op:
        batch_op.create_index(batch_op.f("ix_resident_feedback_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_resident_feedback_created_at"), ["created_at"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("resident_feedback") as batch_op:
        batch_op.drop_index(batch_op.f("ix_resident_feedback_created_at"))
        batch_op.drop_index(batch_op.f("ix_resident_feedback_resident_id"))
    op.drop_table("resident_feedback")
