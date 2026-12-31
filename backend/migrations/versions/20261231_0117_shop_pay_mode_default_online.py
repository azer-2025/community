"""商户门店收银方式默认改为线上付（已有门店的设置不迁移）。

Revision ID: 0117_shop_pay_mode_default_online
Revises: 0116_merchant_activity_feed
Create Date: 2026-12-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0117_shop_pay_mode_default_online"
down_revision: str | Sequence[str] | None = "0116_merchant_activity_feed"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("merchant_store", schema=None) as batch_op:
        batch_op.alter_column(
            "pay_mode",
            existing_type=sa.String(length=10),
            existing_nullable=False,
            server_default=sa.text("'online'"),
        )


def downgrade() -> None:
    with op.batch_alter_table("merchant_store", schema=None) as batch_op:
        batch_op.alter_column(
            "pay_mode",
            existing_type=sa.String(length=10),
            existing_nullable=False,
            server_default=sa.text("'offline'"),
        )
