"""闲置收藏表（D-297）

Revision ID: 0101
Revises: 0100_drop_slot_unique
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0101_favorite"
down_revision: str | Sequence[str] | None = "0100_drop_slot_unique"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "community_favorite",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("resident_id", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("community_item.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("resident_id", "item_id", name="uq_community_favorite"),
    )
    op.create_index("ix_community_favorite_resident_id", "community_favorite", ["resident_id"])
    op.create_index("ix_community_favorite_item_id", "community_favorite", ["item_id"])


def downgrade() -> None:
    op.drop_index("ix_community_favorite_item_id", table_name="community_favorite")
    op.drop_index("ix_community_favorite_resident_id", table_name="community_favorite")
    op.drop_table("community_favorite")
