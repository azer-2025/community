"""物业缴费 · 居民线上缴（A3-51～A3-53，D-137）：缴费单 bill_payment、缴费明细 bill_payment_item。

Revision ID: 0052
Revises: 0045
Create Date: 2026-11-12 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0052"
down_revision: str | Sequence[str] | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "bill_payment",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("payer", sa.String(length=40), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("pay_no", sa.String(length=32), nullable=False),
        sa.Column("receipt_no", sa.String(length=32), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("paid_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("receipt_no"),
    )
    op.create_index("ix_bill_payment_house_id", "bill_payment", ["house_id"], unique=False)
    op.create_index("ix_bill_payment_status", "bill_payment", ["status"], unique=False)
    op.create_table(
        "bill_payment_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("payment_id", sa.Integer(), nullable=False),
        sa.Column("bill_id", sa.Integer(), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("applied", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["bill_id"], ["bill.id"]),
        sa.ForeignKeyConstraint(["payment_id"], ["bill_payment.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_bill_payment_item_bill_id", "bill_payment_item", ["bill_id"], unique=False)
    op.create_index("ix_bill_payment_item_payment_id", "bill_payment_item", ["payment_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_bill_payment_item_payment_id", table_name="bill_payment_item")
    op.drop_index("ix_bill_payment_item_bill_id", table_name="bill_payment_item")
    op.drop_table("bill_payment_item")
    op.drop_index("ix_bill_payment_status", table_name="bill_payment")
    op.drop_index("ix_bill_payment_house_id", table_name="bill_payment")
    op.drop_table("bill_payment")
