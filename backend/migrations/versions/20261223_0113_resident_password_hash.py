"""居民端登录密码字段（居民登录 / 首次设置密码 / 忘记密码）

Revision ID: 0113_resident_password_hash
Revises: 0112_shop_activity
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0113_resident_password_hash"
down_revision: str | Sequence[str] | None = "0112_shop_activity"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("resident", schema=None) as batch_op:
        batch_op.add_column(sa.Column("password_hash", sa.String(length=200), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("resident", schema=None) as batch_op:
        batch_op.drop_column("password_hash")
