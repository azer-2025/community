"""订单金额快照（D-317）

Revision ID: 0104
Revises: 0103_item_views
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0104_order_price"
down_revision: str | Sequence[str] | None = "0103_item_views"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("community_rent_order", sa.Column("price_fen", sa.Integer(), server_default="0", nullable=False))
    op.add_column("community_rent_order", sa.Column("title", sa.String(60), server_default="", nullable=False))
    op.add_column("community_talent_order", sa.Column("price_fen", sa.Integer(), server_default="0", nullable=False))
    op.add_column("community_talent_order", sa.Column("service", sa.String(40), server_default="", nullable=False))


def downgrade() -> None:
    op.drop_column("community_talent_order", "service")
    op.drop_column("community_talent_order", "price_fen")
    op.drop_column("community_rent_order", "title")
    op.drop_column("community_rent_order", "price_fen")
