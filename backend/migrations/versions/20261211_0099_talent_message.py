"""达人订单聊天表（D-289）

Revision ID: 0099
Revises: 0098_item_kind
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0099_talent_message"
down_revision: str | Sequence[str] | None = "0098_item_kind"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "community_talent_message",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("order_id", sa.Integer(), sa.ForeignKey("community_talent_order.id"), nullable=False),
        sa.Column("from_id", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("to_id", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("body", sa.String(length=300), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_community_talent_message_order_id", "community_talent_message", ["order_id"])
    op.create_index("ix_community_talent_message_from_id", "community_talent_message", ["from_id"])
    op.create_index("ix_community_talent_message_to_id", "community_talent_message", ["to_id"])


def downgrade() -> None:
    op.drop_index("ix_community_talent_message_to_id", table_name="community_talent_message")
    op.drop_index("ix_community_talent_message_from_id", table_name="community_talent_message")
    op.drop_index("ix_community_talent_message_order_id", table_name="community_talent_message")
    op.drop_table("community_talent_message")
