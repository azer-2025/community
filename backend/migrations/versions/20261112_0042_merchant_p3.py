"""商户端 P3 ⑭（D-221、D-222）：操作日志 merchant_log；预约排号 shop_booking_setting、shop_queue、shop_booking。

Revision ID: 0042
Revises: 0041
Create Date: 2026-11-12 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0042"
down_revision: str | Sequence[str] | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_booking",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("slot", sa.String(length=5), nullable=False),
        sa.Column("note", sa.String(length=60), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("cancelled_by", sa.String(length=10), nullable=False),
        sa.Column("cancel_reason", sa.String(length=60), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_shop_booking_resident_id_resident")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_booking_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_booking")),
    )
    with op.batch_alter_table("shop_booking", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_booking_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_booking_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_booking_setting",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("queue_on", sa.Boolean(), nullable=False),
        sa.Column("booking_on", sa.Boolean(), nullable=False),
        sa.Column("slot_minutes", sa.Integer(), nullable=False),
        sa.Column("slot_capacity", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_booking_setting_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_booking_setting")),
        sa.UniqueConstraint("store_id", name=op.f("uq_shop_booking_setting_store_id")),
    )
    op.create_table(
        "shop_queue",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("no", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("called_at", sa.DateTime(), nullable=True),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_shop_queue_resident_id_resident")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_queue_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_queue")),
        sa.UniqueConstraint("store_id", "day", "no", name=op.f("uq_shop_queue_store_id")),
    )
    with op.batch_alter_table("shop_queue", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_queue_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_queue_store_id"), ["store_id"], unique=False)

    op.create_table(
        "merchant_log",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=20), nullable=False),
        sa.Column("target", sa.String(length=60), nullable=False),
        sa.Column("detail", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_merchant_log_merchant_id_merchant")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_merchant_log_store_id_merchant_store")
        ),
        sa.ForeignKeyConstraint(["user_id"], ["merchant_user.id"], name=op.f("fk_merchant_log_user_id_merchant_user")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant_log")),
    )
    with op.batch_alter_table("merchant_log", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_merchant_log_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_merchant_log_merchant_id"), ["merchant_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("merchant_log", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_merchant_log_merchant_id"))
        batch_op.drop_index(batch_op.f("ix_merchant_log_created_at"))

    op.drop_table("merchant_log")
    with op.batch_alter_table("shop_queue", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_queue_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_queue_resident_id"))

    op.drop_table("shop_queue")
    op.drop_table("shop_booking_setting")
    with op.batch_alter_table("shop_booking", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_booking_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_booking_resident_id"))

    op.drop_table("shop_booking")
