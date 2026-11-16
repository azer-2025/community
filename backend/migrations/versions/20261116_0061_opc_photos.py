"""手艺人自己传信息（D-149）：opc_studio 加从业年限、服务范围，新表 opc_photo（本人照片、作品、资质证书）。

Revision ID: 0061
Revises: 0060
Create Date: 2026-11-16 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0061"
down_revision: str | Sequence[str] | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("opc_studio") as batch_op:
        batch_op.add_column(sa.Column("years", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("scopes", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))
    op.create_table(
        "opc_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("studio_id", sa.Integer(), nullable=True),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("thumb_id", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.ForeignKeyConstraint(["studio_id"], ["opc_studio.id"]),
        sa.ForeignKeyConstraint(["thumb_id"], ["stored_file.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_opc_photo_resident_id"), "opc_photo", ["resident_id"], unique=False)
    op.create_index(op.f("ix_opc_photo_studio_id"), "opc_photo", ["studio_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_opc_photo_studio_id"), table_name="opc_photo")
    op.drop_index(op.f("ix_opc_photo_resident_id"), table_name="opc_photo")
    op.drop_table("opc_photo")
    with op.batch_alter_table("opc_studio") as batch_op:
        batch_op.drop_column("scopes")
        batch_op.drop_column("years")
