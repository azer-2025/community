"""商户端补齐（D-225）：商户的技能开关 merchant.skills、账号的通知开关 merchant_user.notify（原来只存在手机上）；
按小时的单数 shop_hourly_orders 加来源 source（收款流水导入，同一天同一个来源覆盖）；
商品照片 shop_product.photo_id、thumb_id；商户的反馈 merchant_feedback（AI 店长答复好不好、帮助与反馈）。

Revision ID: 0046
Revises: 0045
Create Date: 2026-11-13 09:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0046"
down_revision: str | Sequence[str] | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("merchant") as batch:
        batch.add_column(sa.Column("skills", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
    with op.batch_alter_table("merchant_user") as batch:
        batch.add_column(sa.Column("notify", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
    with op.batch_alter_table("shop_hourly_orders") as batch:
        batch.add_column(sa.Column("source", sa.String(length=10), nullable=False, server_default=""))
        batch.drop_constraint("uq_shop_hourly_orders_store_id", type_="unique")
        batch.create_unique_constraint("uq_shop_hourly_orders_store_id", ["store_id", "on_date", "hour", "source"])
    with op.batch_alter_table("shop_product") as batch:
        batch.add_column(sa.Column("photo_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("thumb_id", sa.Integer(), nullable=True))
        batch.create_foreign_key("fk_shop_product_photo_id_stored_file", "stored_file", ["photo_id"], ["id"])
        batch.create_foreign_key("fk_shop_product_thumb_id_stored_file", "stored_file", ["thumb_id"], ["id"])
    op.create_table(
        "merchant_feedback",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("merchant_user_id", sa.Integer(), nullable=False),
        sa.Column("chat_id", sa.Integer(), nullable=True),
        sa.Column("trace_id", sa.String(length=64), nullable=False),
        sa.Column("good", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(length=20), nullable=False),
        sa.Column("text", sa.String(length=500), nullable=False),
        sa.Column("reply", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["chat_id"], ["shop_chat.id"], name=op.f("fk_merchant_feedback_chat_id_shop_chat")),
        sa.ForeignKeyConstraint(
            ["merchant_user_id"], ["merchant_user.id"], name=op.f("fk_merchant_feedback_merchant_user_id_merchant_user")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant_feedback")),
    )
    op.create_index(op.f("ix_merchant_feedback_chat_id"), "merchant_feedback", ["chat_id"])
    op.create_index(op.f("ix_merchant_feedback_merchant_user_id"), "merchant_feedback", ["merchant_user_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_merchant_feedback_merchant_user_id"), table_name="merchant_feedback")
    op.drop_index(op.f("ix_merchant_feedback_chat_id"), table_name="merchant_feedback")
    op.drop_table("merchant_feedback")
    with op.batch_alter_table("shop_product") as batch:
        batch.drop_constraint("fk_shop_product_thumb_id_stored_file", type_="foreignkey")
        batch.drop_constraint("fk_shop_product_photo_id_stored_file", type_="foreignkey")
        batch.drop_column("thumb_id")
        batch.drop_column("photo_id")
    with op.batch_alter_table("shop_hourly_orders") as batch:
        batch.drop_constraint("uq_shop_hourly_orders_store_id", type_="unique")
        batch.create_unique_constraint("uq_shop_hourly_orders_store_id", ["store_id", "on_date", "hour"])
        batch.drop_column("source")
    with op.batch_alter_table("merchant_user") as batch:
        batch.drop_column("notify")
    with op.batch_alter_table("merchant") as batch:
        batch.drop_column("skills")
