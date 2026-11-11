"""支付（A2-45～A2-47）：支付单、支付流水、退款流水；AI 绘画冲印单（B3-35、B3-36）；
drawing_work 加「已带 AI 生成标识」（B3-34）和分享链接（B3-33）。D-117。

Revision ID: 0024
Revises: 0023
Create Date: 2026-11-11 14:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | Sequence[str] | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pay_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("no", sa.String(length=32), nullable=False),
        sa.Column("biz", sa.String(length=20), nullable=False),
        sa.Column("biz_id", sa.Integer(), nullable=False),
        sa.Column("subject", sa.String(length=60), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("refunded_fen", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=10), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("paid_at", sa.DateTime(), nullable=True),
        sa.Column("closed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_pay_order_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_order")),
        sa.UniqueConstraint("biz", "biz_id", name="uq_pay_order_biz"),
        sa.UniqueConstraint("no", name=op.f("uq_pay_order_no")),
    )
    with op.batch_alter_table("pay_order", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pay_order_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_pay_order_status"), ["status"], unique=False)

    op.create_table(
        "pay_refund",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("no", sa.String(length=32), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=100), nullable=False),
        sa.Column("channel_refund_id", sa.String(length=64), nullable=False),
        sa.Column("by", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["pay_order.id"], name=op.f("fk_pay_refund_order_id_pay_order")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_refund")),
        sa.UniqueConstraint("no", name=op.f("uq_pay_refund_no")),
    )
    with op.batch_alter_table("pay_refund", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pay_refund_order_id"), ["order_id"], unique=False)

    op.create_table(
        "pay_txn",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=10), nullable=False),
        sa.Column("channel_txn_id", sa.String(length=64), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("raw", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["pay_order.id"], name=op.f("fk_pay_txn_order_id_pay_order")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_txn")),
        sa.UniqueConstraint("channel", "channel_txn_id", name="uq_pay_txn_channel"),
    )
    with op.batch_alter_table("pay_txn", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pay_txn_order_id"), ["order_id"], unique=False)

    op.create_table(
        "print_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("work_id", sa.Integer(), nullable=False),
        sa.Column("size", sa.String(length=10), nullable=False),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("unit_fen", sa.Integer(), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("pay_no", sa.String(length=32), nullable=False),
        sa.Column("pickup_code", sa.String(length=8), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("paid_at", sa.DateTime(), nullable=True),
        sa.Column("printed_at", sa.DateTime(), nullable=True),
        sa.Column("printed_by", sa.Integer(), nullable=True),
        sa.Column("arrived_at", sa.DateTime(), nullable=True),
        sa.Column("arrived_by", sa.Integer(), nullable=True),
        sa.Column("picked_at", sa.DateTime(), nullable=True),
        sa.Column("picked_by", sa.Integer(), nullable=True),
        sa.Column("closed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["arrived_by"], ["staff.id"], name=op.f("fk_print_order_arrived_by_staff")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_print_order_house_id_house")),
        sa.ForeignKeyConstraint(["picked_by"], ["staff.id"], name=op.f("fk_print_order_picked_by_staff")),
        sa.ForeignKeyConstraint(["printed_by"], ["staff.id"], name=op.f("fk_print_order_printed_by_staff")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_print_order_resident_id_resident")),
        sa.ForeignKeyConstraint(["work_id"], ["drawing_work.id"], name=op.f("fk_print_order_work_id_drawing_work")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_print_order")),
    )
    with op.batch_alter_table("print_order", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_print_order_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_print_order_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_print_order_status"), ["status"], unique=False)

    with op.batch_alter_table("drawing_work", schema=None) as batch_op:
        batch_op.add_column(sa.Column("labeled", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch_op.add_column(sa.Column("share_token", sa.String(length=32), nullable=True))
        batch_op.create_unique_constraint(batch_op.f("uq_drawing_work_share_token"), ["share_token"])



def downgrade() -> None:
    with op.batch_alter_table("drawing_work", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("uq_drawing_work_share_token"), type_="unique")
        batch_op.drop_column("share_token")
        batch_op.drop_column("labeled")

    with op.batch_alter_table("print_order", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_print_order_status"))
        batch_op.drop_index(batch_op.f("ix_print_order_resident_id"))
        batch_op.drop_index(batch_op.f("ix_print_order_created_at"))

    op.drop_table("print_order")
    with op.batch_alter_table("pay_txn", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pay_txn_order_id"))

    op.drop_table("pay_txn")
    with op.batch_alter_table("pay_refund", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pay_refund_order_id"))

    op.drop_table("pay_refund")
    with op.batch_alter_table("pay_order", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pay_order_status"))
        batch_op.drop_index(batch_op.f("ix_pay_order_resident_id"))

    op.drop_table("pay_order")
