"""AI 问诊危急拦截记录：说到危急症状记一条、通知了几位家人。D-125，A3-48。

Revision ID: 0038
Revises: 0035
Create Date: 2026-11-12 14:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0038"
down_revision: str | Sequence[str] | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "health_sos",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("family_told", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_health_sos_resident_id"), "health_sos", ["resident_id"], unique=False)
    op.create_index(op.f("ix_health_sos_created_at"), "health_sos", ["created_at"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_health_sos_created_at"), table_name="health_sos")
    op.drop_index(op.f("ix_health_sos_resident_id"), table_name="health_sos")
    op.drop_table("health_sos")
