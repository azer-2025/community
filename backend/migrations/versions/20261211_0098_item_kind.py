"""闲置分好物/房屋，带计价单位（D-282）

Revision ID: 0098
Revises: 0097_item_place
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0098_item_kind"
down_revision: str | Sequence[str] | None = "0097_item_place"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("community_item", sa.Column("kind", sa.String(length=10), server_default="goods", nullable=False))
    op.add_column("community_item", sa.Column("unit", sa.String(length=6), server_default="次", nullable=False))


def downgrade() -> None:
    op.drop_column("community_item", "unit")
    op.drop_column("community_item", "kind")
