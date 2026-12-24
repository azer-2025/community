"""商家活动同步到居民端社区活动列表（只展示信息）。

Revision ID: 0116_merchant_activity_feed
Revises: 0115_community_order_payment
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0116_merchant_activity_feed"
down_revision: str | Sequence[str] | None = "0115_community_order_payment"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _tables():
    shop = sa.table(
        "shop_activity",
        sa.column("id", sa.Integer()),
        sa.column("title", sa.String()),
        sa.column("body", sa.Text()),
        sa.column("place", sa.String()),
        sa.column("starts_at", sa.DateTime()),
        sa.column("ends_at", sa.DateTime()),
        sa.column("capacity", sa.Integer()),
        sa.column("status", sa.String()),
        sa.column("created_at", sa.DateTime()),
    )
    notice = sa.table(
        "notice",
        sa.column("id", sa.Integer()),
        sa.column("kind", sa.String()),
        sa.column("shop_activity_id", sa.Integer()),
        sa.column("title", sa.String()),
        sa.column("body", sa.Text()),
        sa.column("place", sa.String()),
        sa.column("start_at", sa.DateTime()),
        sa.column("end_at", sa.DateTime()),
        sa.column("capacity", sa.Integer()),
        sa.column("published", sa.Boolean()),
        sa.column("photos", sa.JSON()),
        sa.column("created_at", sa.DateTime()),
    )
    return shop, notice


def upgrade() -> None:
    with op.batch_alter_table("notice") as batch_op:
        batch_op.add_column(sa.Column("shop_activity_id", sa.Integer(), nullable=True))
        batch_op.create_index("ix_notice_shop_activity_id", ["shop_activity_id"], unique=True)
        batch_op.create_foreign_key(
            "fk_notice_shop_activity_id_shop_activity",
            "shop_activity",
            ["shop_activity_id"],
            ["id"],
        )

    bind = op.get_bind()
    shop, notice = _tables()
    rows = bind.execute(
        sa.select(
            shop.c.id,
            shop.c.title,
            shop.c.body,
            shop.c.place,
            shop.c.starts_at,
            shop.c.ends_at,
            shop.c.capacity,
            shop.c.created_at,
        ).where(shop.c.status == "published")
    ).mappings()
    for row in rows:
        linked = bind.execute(sa.select(notice.c.id).where(notice.c.shop_activity_id == row.id)).first()
        if linked:
            continue
        bind.execute(
            notice.insert().values(
                kind="activity",
                shop_activity_id=row.id,
                title=row.title[:100],
                body=row.body or "",
                place=(row.place or "")[:60],
                start_at=row.starts_at,
                end_at=row.ends_at,
                capacity=row.capacity,
                published=True,
                photos=[],
                created_at=row.created_at,
            )
        )


def downgrade() -> None:
    bind = op.get_bind()
    _, notice = _tables()
    bind.execute(sa.delete(notice).where(notice.c.shop_activity_id.is_not(None)))
    with op.batch_alter_table("notice") as batch_op:
        batch_op.drop_constraint("fk_notice_shop_activity_id_shop_activity", type_="foreignkey")
        batch_op.drop_index("ix_notice_shop_activity_id")
        batch_op.drop_column("shop_activity_id")
