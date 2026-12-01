"""ai_call 记商户、操作者、业务动作和关联号（D-243）

Revision ID: 0070
Revises: 0069
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0070"
down_revision: str | Sequence[str] | None = "0069"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # SQLite 不支持直接加外键，统一走 batch（两种库都能跑）
    with op.batch_alter_table("ai_call") as b:
        b.add_column(sa.Column("merchant_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("staff_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("action", sa.String(length=40), nullable=True))
        b.add_column(sa.Column("request_id", sa.String(length=40), nullable=True))
        b.create_foreign_key("fk_ai_call_merchant", "merchant", ["merchant_id"], ["id"])
        b.create_foreign_key("fk_ai_call_staff", "staff", ["staff_id"], ["id"])
        b.create_index("ix_ai_call_merchant_id", ["merchant_id"])
        b.create_index("ix_ai_call_request_id", ["request_id"])


def downgrade() -> None:
    with op.batch_alter_table("ai_call") as b:
        b.drop_index("ix_ai_call_request_id")
        b.drop_index("ix_ai_call_merchant_id")
        b.drop_constraint("fk_ai_call_staff", type_="foreignkey")
        b.drop_constraint("fk_ai_call_merchant", type_="foreignkey")
        b.drop_column("request_id")
        b.drop_column("action")
        b.drop_column("staff_id")
        b.drop_column("merchant_id")
