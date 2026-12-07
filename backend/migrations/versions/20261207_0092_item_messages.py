"""闲置转让的站内私信（D-251）

Revision ID: 0092
Revises: 0091_community_modules
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0092_item_messages"
down_revision: str | Sequence[str] | None = "0091_community_modules"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "community_item_message",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("from_id", sa.Integer(), nullable=False),
        sa.Column("to_id", sa.Integer(), nullable=False),
        sa.Column("body", sa.String(length=300), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("read_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["item_id"], ["community_item.id"]),
        sa.ForeignKeyConstraint(["from_id"], ["resident.id"]),
        sa.ForeignKeyConstraint(["to_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_item_message_item_id", "community_item_message", ["item_id"])
    op.create_index("ix_community_item_message_to_id", "community_item_message", ["to_id"])


def downgrade() -> None:
    op.drop_index("ix_community_item_message_to_id", table_name="community_item_message")
    op.drop_index("ix_community_item_message_item_id", table_name="community_item_message")
    op.drop_table("community_item_message")
