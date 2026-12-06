"""Bind each WeChat web payment to its original checkout mode and payer."""

import sqlalchemy as sa
from alembic import op

revision = "0091_wechat_web_prepay"
down_revision = "0090_essay_corrections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("pay_order", sa.Column("wechat_prepay_id", sa.String(64), nullable=True))
    op.add_column("pay_order", sa.Column("wechat_trade_type", sa.String(5), nullable=True))
    op.add_column("pay_order", sa.Column("wechat_payer_hash", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("pay_order", "wechat_payer_hash")
    op.drop_column("pay_order", "wechat_trade_type")
    op.drop_column("pay_order", "wechat_prepay_id")
