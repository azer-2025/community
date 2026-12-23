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


def _resident_columns() -> set[str]:
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns("resident")}


def upgrade() -> None:
    # 测试服务器上该列已经存在（居民登录提交先于迁移上线），重复部署时跳过，空库正常补列
    if "password_hash" in _resident_columns():
        return
    with op.batch_alter_table("resident", schema=None) as batch_op:
        batch_op.add_column(sa.Column("password_hash", sa.String(length=200), nullable=False, server_default=""))


def downgrade() -> None:
    if "password_hash" not in _resident_columns():
        return
    with op.batch_alter_table("resident", schema=None) as batch_op:
        batch_op.drop_column("password_hash")
