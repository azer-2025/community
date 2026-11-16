"""技能培训（D-144）：opc_course 课、opc_enroll 报名。

Revision ID: 0057
Revises: 0056
Create Date: 2026-11-16 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0057"
down_revision: str | Sequence[str] | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "opc_course",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("field", sa.String(length=10), nullable=False),
        sa.Column("intro", sa.Text(), nullable=False),
        sa.Column("teacher", sa.String(length=20), nullable=False),
        sa.Column("teacher_intro", sa.String(length=60), nullable=False),
        sa.Column("lessons", sa.JSON(), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("seats", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=10), nullable=False),
        sa.Column("place", sa.String(length=60), nullable=False),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_opc_course_starts_at"), "opc_course", ["starts_at"], unique=False)
    op.create_table(
        "opc_enroll",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("course_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("cancelled_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["course_id"], ["opc_course.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("course_id", "resident_id"),
    )
    op.create_index(op.f("ix_opc_enroll_course_id"), "opc_enroll", ["course_id"], unique=False)
    op.create_index(op.f("ix_opc_enroll_resident_id"), "opc_enroll", ["resident_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_opc_enroll_resident_id"), table_name="opc_enroll")
    op.drop_index(op.f("ix_opc_enroll_course_id"), table_name="opc_enroll")
    op.drop_table("opc_enroll")
    op.drop_index(op.f("ix_opc_course_starts_at"), table_name="opc_course")
    op.drop_table("opc_course")
