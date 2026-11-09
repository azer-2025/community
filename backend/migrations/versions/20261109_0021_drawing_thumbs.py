"""AI 绘画作品加缩略图 drawing_work.thumb_file_ids（结果图转 WebP、列表用缩略图）

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-09 21:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | Sequence[str] | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("drawing_work") as batch_op:
        batch_op.add_column(sa.Column("thumb_file_ids", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))


def downgrade() -> None:
    with op.batch_alter_table("drawing_work") as batch_op:
        batch_op.drop_column("thumb_file_ids")
