"""闲置加发布地址与发货方式（D-279）

Revision ID: 0097
Revises: 0096_notice_photos
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0097_item_place"
down_revision: str | Sequence[str] | None = "0096_notice_photos"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("community_item", sa.Column("place", sa.String(length=120), server_default="", nullable=False))
    op.add_column("community_item", sa.Column("delivery", sa.String(length=10), server_default="自提", nullable=False))


def downgrade() -> None:
    op.drop_column("community_item", "delivery")
    op.drop_column("community_item", "place")
