"""Remember the household of an app purchase at checkout.

Revision ID: 0089_app_purchase_ledger
Revises: 0088_family_services
"""

import sqlalchemy as sa
from alembic import op

revision = "0089_app_purchase_ledger"
down_revision = "0088_family_services"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("pay_order") as batch:
        batch.add_column(sa.Column("ledger_house_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("ledger_house_group", sa.String(10), nullable=True))
        batch.create_foreign_key(
            "fk_pay_order_ledger_house_id_house", "house", ["ledger_house_id"], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    with op.batch_alter_table("pay_order") as batch:
        batch.drop_constraint("fk_pay_order_ledger_house_id_house", type_="foreignkey")
        batch.drop_column("ledger_house_group")
        batch.drop_column("ledger_house_id")
