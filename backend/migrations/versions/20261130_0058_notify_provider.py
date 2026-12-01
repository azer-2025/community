"""消息通知真发通道（A3-25、A3-28）：notify_message 记下用哪个服务商发的、回执号、用哪个报备模板。

没配通道时这三列留空，结果仍是「只记录没发出」，原因写在 reason 里（docs/notify-providers.md）。

Revision ID: 0058
Revises: 0057
Create Date: 2026-11-30 14:50:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0058"
down_revision: str | Sequence[str] | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("notify_message") as batch:
        batch.add_column(sa.Column("provider", sa.String(length=20), nullable=False, server_default=""))
        batch.add_column(sa.Column("provider_msg_id", sa.String(length=60), nullable=False, server_default=""))
        batch.add_column(sa.Column("template", sa.String(length=40), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("notify_message") as batch:
        batch.drop_column("template")
        batch.drop_column("provider_msg_id")
        batch.drop_column("provider")
