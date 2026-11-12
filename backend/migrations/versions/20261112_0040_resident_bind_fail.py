"""居民绑定房屋（D-127）：台账核对没通过的记录 resident_bind_fail。

Revision ID: 0040
Revises: 0037
Create Date: 2026-11-12 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0040"
down_revision: str | Sequence[str] | None = "0037"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "resident_bind_fail",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_resident_bind_fail_phone", "resident_bind_fail", ["phone", "created_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_resident_bind_fail_phone", table_name="resident_bind_fail")
    op.drop_table("resident_bind_fail")
