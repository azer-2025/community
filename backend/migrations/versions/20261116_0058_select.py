"""社区优选（D-146）：select_product 商品、select_origin 产地溯源、select_order 预订、select_group 拼团接龙、select_join 接龙的人。

Revision ID: 0058
Revises: 0057
Create Date: 2026-11-16 15:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0058"
down_revision: str | Sequence[str] | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "select_product",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("emoji", sa.String(length=8), nullable=False),
        sa.Column("color", sa.String(length=10), nullable=False),
        sa.Column("category", sa.String(length=10), nullable=False),
        sa.Column("festival", sa.String(length=10), nullable=False),
        sa.Column("spec", sa.String(length=40), nullable=False),
        sa.Column("intro", sa.Text(), nullable=False),
        sa.Column("contents", sa.JSON(), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("orig_fen", sa.Integer(), nullable=False),
        sa.Column("stock", sa.Integer(), nullable=False),
        sa.Column("ways", sa.JSON(), nullable=False),
        sa.Column("cutoff_at", sa.DateTime(), nullable=True),
        sa.Column("ship_on", sa.Date(), nullable=True),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.Column("on_sale", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_select_product_kind"), "select_product", ["kind"], unique=False)
    op.create_table(
        "select_origin",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("place", sa.String(length=40), nullable=False),
        sa.Column("farm", sa.String(length=40), nullable=False),
        sa.Column("farmer", sa.String(length=40), nullable=False),
        sa.Column("story", sa.Text(), nullable=False),
        sa.Column("made_kind", sa.String(length=10), nullable=False),
        sa.Column("made_on", sa.Date(), nullable=False),
        sa.Column("lab", sa.String(length=40), nullable=False),
        sa.Column("report_no", sa.String(length=30), nullable=False),
        sa.Column("checks", sa.JSON(), nullable=False),
        sa.Column("verdict", sa.String(length=40), nullable=False),
        sa.Column("steps", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(["product_id"], ["select_product.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("product_id"),
    )
    op.create_table(
        "select_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("way", sa.String(length=10), nullable=False),
        sa.Column("place", sa.String(length=60), nullable=False),
        sa.Column("cutoff_at", sa.DateTime(), nullable=False),
        sa.Column("pickup_on", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["product_id"], ["select_product.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_select_order_resident_id"), "select_order", ["resident_id"], unique=False)
    op.create_index(op.f("ix_select_order_product_id"), "select_order", ["product_id"], unique=False)
    op.create_index(op.f("ix_select_order_pickup_on"), "select_order", ["pickup_on"], unique=False)
    op.create_table(
        "select_group",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("emoji", sa.String(length=8), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("unit", sa.String(length=10), nullable=False),
        sa.Column("target", sa.Integer(), nullable=False),
        sa.Column("deadline", sa.DateTime(), nullable=False),
        sa.Column("intro", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_select_group_resident_id"), "select_group", ["resident_id"], unique=False)
    op.create_index(op.f("ix_select_group_deadline"), "select_group", ["deadline"], unique=False)
    op.create_table(
        "select_join",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("withdrawn_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["group_id"], ["select_group.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("group_id", "resident_id"),
    )
    op.create_index(op.f("ix_select_join_group_id"), "select_join", ["group_id"], unique=False)
    op.create_index(op.f("ix_select_join_resident_id"), "select_join", ["resident_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_select_join_resident_id"), table_name="select_join")
    op.drop_index(op.f("ix_select_join_group_id"), table_name="select_join")
    op.drop_table("select_join")
    op.drop_index(op.f("ix_select_group_deadline"), table_name="select_group")
    op.drop_index(op.f("ix_select_group_resident_id"), table_name="select_group")
    op.drop_table("select_group")
    op.drop_index(op.f("ix_select_order_pickup_on"), table_name="select_order")
    op.drop_index(op.f("ix_select_order_product_id"), table_name="select_order")
    op.drop_index(op.f("ix_select_order_resident_id"), table_name="select_order")
    op.drop_table("select_order")
    op.drop_table("select_origin")
    op.drop_index(op.f("ix_select_product_kind"), table_name="select_product")
    op.drop_table("select_product")
