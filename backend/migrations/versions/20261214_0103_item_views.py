"""闲置加浏览数（D-316）

Revision ID: 0103
Revises: 0102_talent_skill_rename
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0103_item_views"
down_revision: str | Sequence[str] | None = "0102_talent_skill_rename"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("community_item", sa.Column("view_count", sa.Integer(), server_default="0", nullable=False))


def downgrade() -> None:
    op.drop_column("community_item", "view_count")
