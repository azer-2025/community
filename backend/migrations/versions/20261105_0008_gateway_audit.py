"""网关鉴权与审计：智能体令牌加停用状态，审计日志加脱敏后的参数和来源（A2-11～A2-14）

Revision ID: 0008
Revises: 0007
Create Date: 2026-11-05 14:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | Sequence[str] | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("agent_client") as t:
        t.add_column(sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()))
    with op.batch_alter_table("audit_log") as t:
        t.add_column(sa.Column("params", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
        t.add_column(sa.Column("source", sa.String(length=60), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("audit_log") as t:
        t.drop_column("source")
        t.drop_column("params")
    with op.batch_alter_table("agent_client") as t:
        t.drop_column("enabled")
