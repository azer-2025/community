"""处理记录加照片 ticket_event.photos（B1-18）

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-03 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 已有的处理记录都没有照片，用空列表填上
    with op.batch_alter_table("ticket_event") as batch_op:
        batch_op.add_column(sa.Column("photos", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))


def downgrade() -> None:
    with op.batch_alter_table("ticket_event") as batch_op:
        batch_op.drop_column("photos")
