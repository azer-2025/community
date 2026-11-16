"""商户端去掉技能开关（D-139）：技能 / 服务开关只在运营端「服务分发」，删 merchant.skills；
操作日志里「开关技能」这种动作没有了，旧记录一起删（规则 rules/merchant.py 的 LOG_ACTIONS 里已去掉）。

Revision ID: 0056
Revises: 0055
Create Date: 2026-11-13 16:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0056"
down_revision: str | Sequence[str] | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DELETE FROM merchant_log WHERE action = 'skill_edit'")
    with op.batch_alter_table("merchant") as batch:
        batch.drop_column("skills")


def downgrade() -> None:
    with op.batch_alter_table("merchant") as batch:
        batch.add_column(sa.Column("skills", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
