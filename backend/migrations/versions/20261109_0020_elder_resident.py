"""老人档案关联居民档案 elder.resident_id（D-208）

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-09 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | Sequence[str] | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("elder") as batch_op:
        batch_op.add_column(sa.Column("resident_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key("fk_elder_resident_id_resident", "resident", ["resident_id"], ["id"])
        batch_op.create_unique_constraint("uq_elder_resident_id", ["resident_id"])
    # 已有档案：同一套房里手机号和老人本人电话一样的居民就是老人自己
    op.execute(
        """
        UPDATE elder SET resident_id = (
            SELECT MIN(r.id) FROM resident r WHERE r.house_id = elder.house_id AND r.phone = elder.phone
        )
        WHERE elder.phone <> ''
        """
    )


def downgrade() -> None:
    with op.batch_alter_table("elder") as batch_op:
        batch_op.drop_constraint("uq_elder_resident_id", type_="unique")
        batch_op.drop_constraint("fk_elder_resident_id_resident", type_="foreignkey")
        batch_op.drop_column("resident_id")
