"""积分预扣：credit_hold + credit_hold_line（D-248）

Revision ID: 0080
Revises: 0079
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0080"
down_revision: str | Sequence[str] | None = "0079"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "credit_hold",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=24), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("ref_type", sa.String(length=16), nullable=True),
        sa.Column("ref_id", sa.Integer(), nullable=True),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_credit_hold_merchant_id", "credit_hold", ["merchant_id"])
    op.create_index("ix_credit_hold_status", "credit_hold", ["status"])

    op.create_table(
        "credit_hold_line",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("hold_id", sa.Integer(), nullable=False),
        sa.Column("batch_id", sa.Integer(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["batch_id"], ["credit_batch.id"]),
        sa.ForeignKeyConstraint(["hold_id"], ["credit_hold.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("hold_id", "batch_id", name="uq_credit_hold_line"),
    )
    op.create_index("ix_credit_hold_line_hold_id", "credit_hold_line", ["hold_id"])


def downgrade() -> None:
    op.drop_index("ix_credit_hold_line_hold_id", table_name="credit_hold_line")
    op.drop_table("credit_hold_line")
    op.drop_index("ix_credit_hold_status", table_name="credit_hold")
    op.drop_index("ix_credit_hold_merchant_id", table_name="credit_hold")
    op.drop_table("credit_hold")
