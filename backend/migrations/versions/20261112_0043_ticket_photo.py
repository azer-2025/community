"""工单照片（D-129）：新表 ticket_photo，处理记录的照片从地址列表 ticket_event.photos 改成引用它。

原来的 ticket_event.photos 存的是照片地址，只有演示数据里的三张示意图，删掉不迁。
0042 是 B 的 #181（商户端 P3）占的号；它还没合，这里先接 main 上的 0041，后合的一方把 down_revision 改成对方的。

Revision ID: 0043
Revises: 0041
Create Date: 2026-11-12 22:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0043"
down_revision: str | Sequence[str] | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ticket_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("large_id", sa.Integer(), nullable=False),
        sa.Column("thumb_id", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("uploader", sa.String(length=40), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["event_id"], ["ticket_event.id"]),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"]),
        sa.ForeignKeyConstraint(["large_id"], ["stored_file.id"]),
        sa.ForeignKeyConstraint(["thumb_id"], ["stored_file.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("file_id"),
    )
    op.create_index("ix_ticket_photo_uploader", "ticket_photo", ["uploader"], unique=False)
    op.create_index("ix_ticket_photo_event_id", "ticket_photo", ["event_id"], unique=False)
    with op.batch_alter_table("ticket_event") as batch_op:
        batch_op.drop_column("photos")


def downgrade() -> None:
    with op.batch_alter_table("ticket_event") as batch_op:
        batch_op.add_column(sa.Column("photos", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))
    op.drop_index("ix_ticket_photo_event_id", table_name="ticket_photo")
    op.drop_index("ix_ticket_photo_uploader", table_name="ticket_photo")
    op.drop_table("ticket_photo")
