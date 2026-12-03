"""商户 AI 积分：账户 + 批次（D-248）

Revision ID: 0079
Revises: 0078
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0079"
down_revision: str | Sequence[str] | None = "0078"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "merchant_credit_account",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("month_grant", sa.Integer(), nullable=False),
        sa.Column("month_used", sa.Integer(), nullable=False),
        sa.Column("granted_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_merchant_credit_account_merchant_id", "merchant_credit_account", ["merchant_id"], unique=True)

    op.create_table(
        "credit_batch",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("remaining", sa.Integer(), nullable=False),
        sa.Column("period", sa.String(length=7), nullable=True),
        sa.Column("granted_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=True),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("merchant_id", "kind", "period", name="uq_credit_batch_period"),
    )
    op.create_index("ix_credit_batch_merchant_id", "credit_batch", ["merchant_id"])
    op.create_index("ix_credit_batch_expires_at", "credit_batch", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_credit_batch_expires_at", table_name="credit_batch")
    op.drop_index("ix_credit_batch_merchant_id", table_name="credit_batch")
    op.drop_table("credit_batch")
    op.drop_index("ix_merchant_credit_account_merchant_id", table_name="merchant_credit_account")
    op.drop_table("merchant_credit_account")
