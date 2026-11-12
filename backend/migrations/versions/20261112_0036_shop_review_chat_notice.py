"""AI 店长连着办事（D-217）：居民评价 shop_review、和 AI 店长的对话 shop_chat、店内通知 shop_notice。

Revision ID: 0036
Revises: 0035
Create Date: 2026-11-12 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | Sequence[str] | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_review",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("stars", sa.Integer(), nullable=False),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("reply", sa.String(length=300), nullable=False),
        sa.Column("reply_at", sa.DateTime(), nullable=True),
        sa.Column("reply_by", sa.Integer(), nullable=True),
        sa.Column("draft", sa.String(length=300), nullable=False),
        sa.Column("draft_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["order_id"], ["shop_order.id"], name=op.f("fk_shop_review_order_id_shop_order")),
        sa.ForeignKeyConstraint(["reply_by"], ["merchant_user.id"], name=op.f("fk_shop_review_reply_by_merchant_user")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_shop_review_resident_id_resident")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_review_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_review")),
        sa.UniqueConstraint("order_id", name=op.f("uq_shop_review_order_id")),
    )
    with op.batch_alter_table("shop_review", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_review_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_review_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_review_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_chat",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_user_id", sa.Integer(), nullable=False),
        sa.Column("messages", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["merchant_user_id"], ["merchant_user.id"], name=op.f("fk_shop_chat_merchant_user_id_merchant_user")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_chat")),
    )
    with op.batch_alter_table("shop_chat", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_chat_merchant_user_id"), ["merchant_user_id"], unique=False)

    op.create_table(
        "shop_notice",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by"], ["merchant_user.id"], name=op.f("fk_shop_notice_created_by_merchant_user")
        ),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_shop_notice_merchant_id_merchant")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_notice_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_notice")),
    )
    with op.batch_alter_table("shop_notice", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_notice_merchant_id"), ["merchant_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_notice_sent_at"), ["sent_at"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("shop_notice", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_notice_sent_at"))
        batch_op.drop_index(batch_op.f("ix_shop_notice_merchant_id"))
    op.drop_table("shop_notice")
    with op.batch_alter_table("shop_chat", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_chat_merchant_user_id"))
    op.drop_table("shop_chat")
    with op.batch_alter_table("shop_review", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_review_store_id"))
        batch_op.drop_index(batch_op.f("ix_shop_review_resident_id"))
        batch_op.drop_index(batch_op.f("ix_shop_review_created_at"))
    op.drop_table("shop_review")
