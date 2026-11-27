"""周边好店的钱（D-235，docs/rules/shop.md「线上支付」「对账」「结算」）：

- merchant_store 加收银方式 pay_mode、佣金 commission_bp、结算周期 settle_cycle；
- shop_order 加线上支付状态 pay_status/pay_no/paid_fen/refunded_fen/paid_at、结算归属 settlement_id；
- 新表 shop_recon（门店按天的收款对账单）、shop_settlement（商户结算单）。

Revision ID: 0057
Revises: 0056
Create Date: 2026-11-26 10:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0057"
down_revision: str | Sequence[str] | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("merchant_store") as batch:
        batch.add_column(sa.Column("pay_mode", sa.String(length=10), nullable=False, server_default="offline"))
        batch.add_column(sa.Column("commission_bp", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("settle_cycle", sa.String(length=10), nullable=False, server_default="day"))

    op.create_table(
        "shop_settlement",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("no", sa.String(length=32), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("period", sa.String(length=20), nullable=False),
        sa.Column("start_day", sa.Date(), nullable=False),
        sa.Column("end_day", sa.Date(), nullable=False),
        sa.Column("orders", sa.Integer(), nullable=False),
        sa.Column("gross_fen", sa.Integer(), nullable=False),
        sa.Column("refund_fen", sa.Integer(), nullable=False),
        sa.Column("commission_fen", sa.Integer(), nullable=False),
        sa.Column("net_fen", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("pay_ref", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(), nullable=True),
        sa.Column("paid_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_shop_settlement_merchant_id_merchant")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_settlement_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_settlement")),
        sa.UniqueConstraint("no", name=op.f("uq_shop_settlement_no")),
        sa.UniqueConstraint("store_id", "period", name=op.f("uq_shop_settlement_store_id")),
    )
    with op.batch_alter_table("shop_settlement", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_settlement_merchant_id"), ["merchant_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_settlement_status"), ["status"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_settlement_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_recon",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("orders", sa.Integer(), nullable=False),
        sa.Column("orders_fen", sa.Integer(), nullable=False),
        sa.Column("channel_fen", sa.Integer(), nullable=False),
        sa.Column("refund_fen", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("checked_at", sa.DateTime(), nullable=True),
        sa.Column("check_note", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_recon_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_recon")),
        sa.UniqueConstraint("store_id", "day", name=op.f("uq_shop_recon_store_id")),
    )
    with op.batch_alter_table("shop_recon", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_recon_day"), ["day"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_recon_store_id"), ["store_id"], unique=False)

    with op.batch_alter_table("shop_order") as batch:
        batch.add_column(sa.Column("pay_status", sa.String(length=10), nullable=False, server_default="none"))
        batch.add_column(sa.Column("pay_no", sa.String(length=32), nullable=False, server_default=""))
        batch.add_column(sa.Column("paid_fen", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("refunded_fen", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("paid_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("settlement_id", sa.Integer(), nullable=True))
        batch.create_index(batch.f("ix_shop_order_pay_status"), ["pay_status"], unique=False)
        batch.create_index(batch.f("ix_shop_order_settlement_id"), ["settlement_id"], unique=False)
        batch.create_foreign_key(
            batch.f("fk_shop_order_settlement_id_shop_settlement"), "shop_settlement", ["settlement_id"], ["id"]
        )


def downgrade() -> None:
    with op.batch_alter_table("shop_order") as batch:
        batch.drop_constraint(batch.f("fk_shop_order_settlement_id_shop_settlement"), type_="foreignkey")
        batch.drop_index(batch.f("ix_shop_order_settlement_id"))
        batch.drop_index(batch.f("ix_shop_order_pay_status"))
        batch.drop_column("settlement_id")
        batch.drop_column("paid_at")
        batch.drop_column("refunded_fen")
        batch.drop_column("paid_fen")
        batch.drop_column("pay_no")
        batch.drop_column("pay_status")

    with op.batch_alter_table("shop_recon", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_recon_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_recon_day"))
    op.drop_table("shop_recon")

    with op.batch_alter_table("shop_settlement", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_settlement_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_settlement_status"))
        batch_op.drop_index(batch_op.f("ix_shop_settlement_merchant_id"))
    op.drop_table("shop_settlement")

    with op.batch_alter_table("merchant_store") as batch:
        batch.drop_column("settle_cycle")
        batch.drop_column("commission_bp")
        batch.drop_column("pay_mode")
