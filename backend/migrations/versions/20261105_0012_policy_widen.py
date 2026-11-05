"""政策库放宽三列（B2-39）：首批政策里办理时限、材料名称、渠道名称有超过原列宽的

Revision ID: 0012
Revises: 0011
Create Date: 2026-11-05 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | Sequence[str] | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WIDEN = [("policy", "time_limit", 40, 100), ("policy_material", "name", 60, 100), ("policy_channel", "name", 60, 120)]


def upgrade() -> None:
    for table, column, old, new in WIDEN:
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.alter_column(column, existing_type=sa.String(length=old), type_=sa.String(length=new))


def downgrade() -> None:
    for table, column, old, new in WIDEN:
        with op.batch_alter_table(table, schema=None) as batch_op:
            batch_op.alter_column(column, existing_type=sa.String(length=new), type_=sa.String(length=old))
