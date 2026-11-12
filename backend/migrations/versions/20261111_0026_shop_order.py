"""周边好店订单（D-215）：shop_order 一单、shop_order_item 单里的商品。居民在居民端下单，商户在商户端接单。

接在 0024（A 的冲印、支付，#161，已合并进 main）后面。0025（A 的社区与附近，a/community）还没合并进 main，
谁后合并谁把 down_revision 改成对方的编号（CLAUDE.md 第 5 节）。

Revision ID: 0026
Revises: 0024
Create Date: 2026-11-11 16:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | Sequence[str] | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("day_no", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=10), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("total_fen", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=60), nullable=False),
        sa.Column("cancel_reason", sa.String(length=60), nullable=False),
        sa.Column("cancelled_by", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("accepted_at", sa.DateTime(), nullable=True),
        sa.Column("ready_at", sa.DateTime(), nullable=True),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_shop_order_resident_id_resident")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_order_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_order")),
        sa.UniqueConstraint("store_id", "day", "day_no", name=op.f("uq_shop_order_store_id")),
    )
    with op.batch_alter_table("shop_order", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_order_day"), ["day"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_order_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_order_status"), ["status"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_order_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_order_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["shop_order.id"], name=op.f("fk_shop_order_item_order_id_shop_order")),
        sa.ForeignKeyConstraint(
            ["product_id"], ["shop_product.id"], name=op.f("fk_shop_order_item_product_id_shop_product")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_order_item")),
    )
    with op.batch_alter_table("shop_order_item", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_order_item_order_id"), ["order_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("shop_order_item", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_order_item_order_id"))

    op.drop_table("shop_order_item")
    with op.batch_alter_table("shop_order", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_order_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_order_status"))
        batch_op.drop_index(batch_op.f("ix_shop_order_resident_id"))
        batch_op.drop_index(batch_op.f("ix_shop_order_day"))

    op.drop_table("shop_order")
