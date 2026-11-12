"""周边好店优惠券（D-219）：商户发的券 shop_coupon、居民领到的券 shop_coupon_claim，订单记用了哪张、减了多少。

Revision ID: 0039
Revises: 0038
Create Date: 2026-11-12 16:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0039"
down_revision: str | Sequence[str] | None = "0038"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_coupon",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("threshold_fen", sa.Integer(), nullable=False),
        sa.Column("cut_fen", sa.Integer(), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("start_on", sa.Date(), nullable=False),
        sa.Column("end_on", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("stopped_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by"], ["merchant_user.id"], name=op.f("fk_shop_coupon_created_by_merchant_user")
        ),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_shop_coupon_merchant_id_merchant")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_coupon_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_coupon")),
    )
    with op.batch_alter_table("shop_coupon", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_coupon_merchant_id"), ["merchant_id"], unique=False)

    op.create_table(
        "shop_coupon_claim",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("coupon_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("claimed_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["coupon_id"], ["shop_coupon.id"], name=op.f("fk_shop_coupon_claim_coupon_id_shop_coupon")
        ),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_shop_coupon_claim_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_coupon_claim")),
    )
    with op.batch_alter_table("shop_coupon_claim", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_coupon_claim_coupon_id"), ["coupon_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_coupon_claim_resident_id"), ["resident_id"], unique=False)

    with op.batch_alter_table("shop_order", schema=None) as batch_op:
        batch_op.add_column(sa.Column("coupon_claim_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("discount_fen", sa.Integer(), server_default="0", nullable=False))
        batch_op.create_index(batch_op.f("ix_shop_order_coupon_claim_id"), ["coupon_claim_id"], unique=False)
        batch_op.create_foreign_key(
            batch_op.f("fk_shop_order_coupon_claim_id_shop_coupon_claim"),
            "shop_coupon_claim",
            ["coupon_claim_id"],
            ["id"],
        )


def downgrade() -> None:
    with op.batch_alter_table("shop_order", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_shop_order_coupon_claim_id_shop_coupon_claim"), type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_shop_order_coupon_claim_id"))
        batch_op.drop_column("discount_fen")
        batch_op.drop_column("coupon_claim_id")

    with op.batch_alter_table("shop_coupon_claim", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_coupon_claim_resident_id"))
        batch_op.drop_index(batch_op.f("ix_shop_coupon_claim_coupon_id"))
    op.drop_table("shop_coupon_claim")

    with op.batch_alter_table("shop_coupon", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_coupon_merchant_id"))
    op.drop_table("shop_coupon")
