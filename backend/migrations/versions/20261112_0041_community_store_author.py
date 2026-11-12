"""社区里的商家（D-220）：帖子、评论可以由入驻门店的店长店员发（merchant_user_id），帖子记跟哪家门店有关（store_id）。

居民和商家正好有一个是作者，用检查约束保证。已有的帖子、评论都是居民发的，不用补数据。

Revision ID: 0041
Revises: 0040
Create Date: 2026-11-12 17:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0041"
down_revision: str | Sequence[str] | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ONE_AUTHOR = "(resident_id IS NULL) <> (merchant_user_id IS NULL)"


def upgrade() -> None:
    with op.batch_alter_table("community_comment", schema=None) as batch_op:
        batch_op.add_column(sa.Column("merchant_user_id", sa.Integer(), nullable=True))
        batch_op.alter_column("resident_id", existing_type=sa.INTEGER(), nullable=True)
        batch_op.create_foreign_key(
            batch_op.f("fk_community_comment_merchant_user_id_merchant_user"),
            "merchant_user",
            ["merchant_user_id"],
            ["id"],
        )
        batch_op.create_check_constraint(op.f("ck_community_comment_one_author"), ONE_AUTHOR)

    with op.batch_alter_table("community_post", schema=None) as batch_op:
        batch_op.add_column(sa.Column("merchant_user_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("store_id", sa.Integer(), nullable=True))
        batch_op.alter_column("resident_id", existing_type=sa.INTEGER(), nullable=True)
        batch_op.create_index(batch_op.f("ix_community_post_store_id"), ["store_id"], unique=False)
        batch_op.create_foreign_key(
            batch_op.f("fk_community_post_merchant_user_id_merchant_user"),
            "merchant_user",
            ["merchant_user_id"],
            ["id"],
        )
        batch_op.create_foreign_key(
            batch_op.f("fk_community_post_store_id_merchant_store"), "merchant_store", ["store_id"], ["id"]
        )
        batch_op.create_check_constraint(op.f("ck_community_post_one_author"), ONE_AUTHOR)



def downgrade() -> None:
    with op.batch_alter_table("community_post", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_community_post_one_author"), type_="check")
        batch_op.drop_constraint(batch_op.f("fk_community_post_store_id_merchant_store"), type_="foreignkey")
        batch_op.drop_constraint(batch_op.f("fk_community_post_merchant_user_id_merchant_user"), type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_community_post_store_id"))
        batch_op.alter_column("resident_id", existing_type=sa.INTEGER(), nullable=False)
        batch_op.drop_column("store_id")
        batch_op.drop_column("merchant_user_id")

    with op.batch_alter_table("community_comment", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_community_comment_one_author"), type_="check")
        batch_op.drop_constraint(batch_op.f("fk_community_comment_merchant_user_id_merchant_user"), type_="foreignkey")
        batch_op.alter_column("resident_id", existing_type=sa.INTEGER(), nullable=False)
        batch_op.drop_column("merchant_user_id")

