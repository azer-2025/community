"""Keep one WeChat prepayment session for each merchant order."""

import sqlalchemy as sa
from alembic import op

revision = "0084"
down_revision = "0083"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("pay_order", sa.Column("wechat_prepay_id", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("pay_order", "wechat_prepay_id")
