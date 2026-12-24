"""周边好店商品详情：详情描述、轮播图

Revision ID: 0114_shop_product_detail
Revises: 0113_resident_password_hash
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0114_shop_product_detail"
down_revision: str | Sequence[str] | None = "0113_resident_password_hash"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("shop_product", schema=None) as batch_op:
        batch_op.add_column(sa.Column("description", sa.Text(), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("gallery", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))


def downgrade() -> None:
    with op.batch_alter_table("shop_product", schema=None) as batch_op:
        batch_op.drop_column("gallery")
        batch_op.drop_column("description")
