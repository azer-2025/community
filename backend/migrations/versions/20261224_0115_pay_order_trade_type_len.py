"""放宽 pay_order.wechat_trade_type 列宽以容纳 NATIVE（6 字符）

Revision ID: 0115_pay_order_trade_type_len
Revises: 0114_shop_product_detail
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0115_pay_order_trade_type_len"
down_revision: str | Sequence[str] | None = "0114_shop_product_detail"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("pay_order", schema=None) as batch_op:
        batch_op.alter_column(
            "wechat_trade_type",
            existing_type=sa.String(length=5),
            type_=sa.String(length=16),
            existing_nullable=True,
        )


def downgrade() -> None:
    with op.batch_alter_table("pay_order", schema=None) as batch_op:
        batch_op.alter_column(
            "wechat_trade_type",
            existing_type=sa.String(length=16),
            type_=sa.String(length=5),
            existing_nullable=True,
        )
