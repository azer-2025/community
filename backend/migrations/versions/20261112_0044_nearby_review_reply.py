"""店铺评价合并（D-224）：nearby_review 加商家回复 reply、reply_at、reply_by 和 AI 店长草稿 draft、draft_at。

0043 是 A 的报修照片（a/photo-upload）占的号，还没合；这里先接 0042，后合的一方把 down_revision 改成对方的。

Revision ID: 0044
Revises: 0042
Create Date: 2026-11-12 21:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0044"
down_revision: str | Sequence[str] | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("nearby_review") as batch_op:
        batch_op.add_column(sa.Column("reply", sa.String(length=300), server_default="", nullable=False))
        batch_op.add_column(sa.Column("reply_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("reply_by", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("draft", sa.String(length=300), server_default="", nullable=False))
        batch_op.add_column(sa.Column("draft_at", sa.DateTime(), nullable=True))
        batch_op.create_foreign_key("fk_nearby_review_reply_by", "merchant_user", ["reply_by"], ["id"])


def downgrade() -> None:
    with op.batch_alter_table("nearby_review") as batch_op:
        batch_op.drop_constraint("fk_nearby_review_reply_by", type_="foreignkey")
        batch_op.drop_column("draft_at")
        batch_op.drop_column("draft")
        batch_op.drop_column("reply_by")
        batch_op.drop_column("reply_at")
        batch_op.drop_column("reply")
