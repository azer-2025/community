"""举报与内容检查（D-258）

Revision ID: 0094
Revises: 0093_reviews_checkin
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0094_target_reports"
down_revision: str | Sequence[str] | None = "0093_reviews_checkin"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "community_target_report",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("target_type", sa.String(length=10), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("target_type", "target_id", "resident_id", name="uq_target_report_once"),
    )
    op.create_index("ix_community_target_report_target_type", "community_target_report", ["target_type"])
    op.create_index("ix_community_target_report_target_id", "community_target_report", ["target_id"])


def downgrade() -> None:
    op.drop_index("ix_community_target_report_target_id", table_name="community_target_report")
    op.drop_index("ix_community_target_report_target_type", table_name="community_target_report")
    op.drop_table("community_target_report")
