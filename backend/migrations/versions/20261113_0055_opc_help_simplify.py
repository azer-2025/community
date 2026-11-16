"""接单赚钱简化（D-140）：去掉共享空间预约和活动报名（删 opc_signup、opc_event、opc_booking、opc_space，连同演示数据）；
手艺人主页加「有空的时间」available、推荐置顶 pinned_at；手艺分类换成社区里的手艺（原来的设计、文案、编程并进
摄影设计、咨询代办、电脑手机）；需求分类收成借东西、寻物、代收代取、办事、其他（原来的搭把手、问事并进办事）。

Revision ID: 0055
Revises: 0054
Create Date: 2026-11-13 14:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0055"
down_revision: str | Sequence[str] | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# 旧手艺分类 → 新分类（rules/opc.py 的 FIELDS）；没列的（edu、craft、media、consult、other）不变
FIELD_MAP = {"design": "media", "write": "consult", "dev": "tech"}


def upgrade() -> None:
    # 先删引用别的表的（报名引用活动、预约引用空间），再删被引用的；表上的索引跟着表一起删
    for table in ("opc_signup", "opc_booking", "opc_event", "opc_space"):
        op.drop_table(table)

    with op.batch_alter_table("opc_studio") as batch:
        batch.add_column(sa.Column("available", sa.String(length=30), nullable=False, server_default=""))
        batch.add_column(sa.Column("pinned_at", sa.DateTime(), nullable=True))
    studio = sa.table("opc_studio", sa.column("field", sa.String))
    for old, new in FIELD_MAP.items():
        op.execute(studio.update().where(studio.c.field == old).values(field=new))
    post = sa.table("community_post", sa.column("help_kind", sa.String))
    op.execute(post.update().where(post.c.help_kind.in_(("hand", "ask"))).values(help_kind="errand"))


def downgrade() -> None:
    post = sa.table("community_post", sa.column("help_kind", sa.String))
    op.execute(post.update().where(post.c.help_kind == "errand").values(help_kind="hand"))
    studio = sa.table("opc_studio", sa.column("field", sa.String))
    op.execute(studio.update().where(studio.c.field == "tech").values(field="dev"))
    for f in ("repair", "clean", "care"):
        op.execute(studio.update().where(studio.c.field == f).values(field="other"))
    with op.batch_alter_table("opc_studio") as batch:
        batch.drop_column("pinned_at")
        batch.drop_column("available")

    # 表结构照 0036 建回来（数据回不来）
    op.create_table(
        "opc_event",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("ends_at", sa.DateTime(), nullable=False),
        sa.Column("place", sa.String(length=60), nullable=False),
        sa.Column("host", sa.String(length=30), nullable=False),
        sa.Column("intro", sa.Text(), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_opc_event")),
    )
    with op.batch_alter_table("opc_event", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_opc_event_starts_at"), ["starts_at"], unique=False)

    op.create_table(
        "opc_space",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=30), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("seats", sa.Integer(), nullable=False),
        sa.Column("place", sa.String(length=60), nullable=False),
        sa.Column("facilities", sa.JSON(), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_opc_space")),
    )
    op.create_table(
        "opc_booking",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("space_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("slot", sa.String(length=5), nullable=False),
        sa.Column("cancelled_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_opc_booking_resident_id_resident")),
        sa.ForeignKeyConstraint(["space_id"], ["opc_space.id"], name=op.f("fk_opc_booking_space_id_opc_space")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_opc_booking")),
    )
    with op.batch_alter_table("opc_booking", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_opc_booking_day"), ["day"], unique=False)
        batch_op.create_index(batch_op.f("ix_opc_booking_resident_id"), ["resident_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_opc_booking_space_id"), ["space_id"], unique=False)

    op.create_table(
        "opc_signup",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["event_id"], ["opc_event.id"], name=op.f("fk_opc_signup_event_id_opc_event")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_opc_signup_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_opc_signup")),
        sa.UniqueConstraint("event_id", "resident_id", name=op.f("uq_opc_signup_event_id")),
    )
    with op.batch_alter_table("opc_signup", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_opc_signup_event_id"), ["event_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_opc_signup_resident_id"), ["resident_id"], unique=False)
