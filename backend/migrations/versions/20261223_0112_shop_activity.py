"""商家活动：店长 / 店员拟稿，店长发布、取消（docs/rules/shop_activity.md）

Revision ID: 0112_shop_activity
Revises: 0111_property_ai
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0112_shop_activity"
down_revision: str | Sequence[str] | None = "0111_property_ai"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_activity",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("merchant_id", sa.Integer(), sa.ForeignKey("merchant.id"), nullable=False),
        sa.Column("store_id", sa.Integer(), sa.ForeignKey("merchant_store.id"), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("place", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("join_mode", sa.String(length=16), nullable=False, server_default="signup"),
        sa.Column("fee_fen", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("capacity", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("cancel_rule", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("poster_file_id", sa.Integer(), sa.ForeignKey("stored_file.id"), nullable=True),
        sa.Column("poster_thumb_file_id", sa.Integer(), sa.ForeignKey("stored_file.id"), nullable=True),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("ends_at", sa.DateTime(), nullable=False),
        sa.Column("signup_deadline", sa.DateTime(), nullable=True),
        sa.Column("status", sa.String(length=12), nullable=False, server_default="draft"),
        sa.Column("cancel_reason", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("joined", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("merchant_user.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_shop_activity_merchant_id", "shop_activity", ["merchant_id"])
    op.create_index("ix_shop_activity_store_id", "shop_activity", ["store_id"])
    op.create_index("ix_shop_activity_status", "shop_activity", ["status"])


def downgrade() -> None:
    op.drop_index("ix_shop_activity_status", table_name="shop_activity")
    op.drop_index("ix_shop_activity_store_id", table_name="shop_activity")
    op.drop_index("ix_shop_activity_merchant_id", table_name="shop_activity")
    op.drop_table("shop_activity")
