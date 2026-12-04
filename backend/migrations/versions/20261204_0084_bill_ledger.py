"""Link automatic household ledger expenses to confirmed bill payments.

Revision ID: 0084_bill_ledger
Revises: 0083
"""

import sqlalchemy as sa
from alembic import op

revision = "0084_bill_ledger"
down_revision = "0083"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bill_payment", sa.Column("house_group", sa.String(length=10), nullable=True))
    with op.batch_alter_table("ledger_entry") as batch:
        batch.add_column(sa.Column("pay_order_id", sa.Integer(), nullable=True))
        batch.create_foreign_key("fk_ledger_entry_pay_order_id_pay_order", "pay_order", ["pay_order_id"], ["id"])
        batch.create_unique_constraint("uq_ledger_entry_pay_order_id", ["pay_order_id"])


def downgrade() -> None:
    with op.batch_alter_table("ledger_entry") as batch:
        batch.drop_constraint("uq_ledger_entry_pay_order_id", type_="unique")
        batch.drop_constraint("fk_ledger_entry_pay_order_id_pay_order", type_="foreignkey")
        batch.drop_column("pay_order_id")
    op.drop_column("bill_payment", "house_group")
