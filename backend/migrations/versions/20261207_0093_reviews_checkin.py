"""评价与活动核销（D-256）

Revision ID: 0093
Revises: 0092_item_messages
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0093_reviews_checkin"
down_revision: str | Sequence[str] | None = "0092_item_messages"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 活动核销：报名记录上加一个核销时间
    op.add_column("signup", sa.Column("checked_in_at", sa.DateTime(), nullable=True))

    op.create_table(
        "community_review",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("target_type", sa.String(length=10), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=False),
        sa.Column("from_id", sa.Integer(), nullable=False),
        sa.Column("to_id", sa.Integer(), nullable=True),
        sa.Column("rating", sa.Integer(), nullable=False),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["from_id"], ["resident.id"]),
        sa.ForeignKeyConstraint(["to_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("target_type", "target_id", "from_id", name="uq_review_once"),
    )
    op.create_index("ix_community_review_target_type", "community_review", ["target_type"])
    op.create_index("ix_community_review_target_id", "community_review", ["target_id"])
    op.create_index("ix_community_review_to_id", "community_review", ["to_id"])


def downgrade() -> None:
    op.drop_index("ix_community_review_to_id", table_name="community_review")
    op.drop_index("ix_community_review_target_id", table_name="community_review")
    op.drop_index("ix_community_review_target_type", table_name="community_review")
    op.drop_table("community_review")
    op.drop_column("signup", "checked_in_at")
