"""去掉订单对档期的唯一约束（D-296）：取消后可重新预约

Revision ID: 0100
Revises: 0099_talent_message
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0100_drop_slot_unique"
down_revision: str | Sequence[str] | None = "0099_talent_message"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("community_talent_order") as batch:
        batch.drop_constraint("uq_community_talent_order_slot_id", type_="unique")
        batch.create_index("ix_community_talent_order_slot_id", ["slot_id"])


def downgrade() -> None:
    with op.batch_alter_table("community_talent_order") as batch:
        batch.drop_index("ix_community_talent_order_slot_id")
        batch.create_unique_constraint("uq_community_talent_order_slot_id", ["slot_id"])
