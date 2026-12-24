"""社区闲置 / 达人预约订单接入平台代收支付。

Revision ID: 0115_community_order_payment
Revises: 0115_pay_order_trade_type_len
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0115_community_order_payment"
down_revision: str | Sequence[str] | None = "0115_pay_order_trade_type_len"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("community_rent_order", "community_talent_order")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(
            table,
            sa.Column("pay_status", sa.String(length=10), nullable=False, server_default="none"),
        )
        op.add_column(table, sa.Column("pay_no", sa.String(length=32), nullable=False, server_default=""))
        op.add_column(table, sa.Column("paid_fen", sa.Integer(), nullable=False, server_default="0"))
        op.add_column(table, sa.Column("refunded_fen", sa.Integer(), nullable=False, server_default="0"))
        op.add_column(table, sa.Column("paid_at", sa.DateTime(), nullable=True))
        op.create_index(f"ix_{table}_pay_status", table, ["pay_status"])


def downgrade() -> None:
    for table in TABLES:
        op.drop_index(f"ix_{table}_pay_status", table_name=table)
        op.drop_column(table, "paid_at")
        op.drop_column(table, "refunded_fen")
        op.drop_column(table, "paid_fen")
        op.drop_column(table, "pay_no")
        op.drop_column(table, "pay_status")
