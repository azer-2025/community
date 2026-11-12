"""AI 店长、营销内容（D-216）：shop_report 推给店长的经营报告；营销内容加小红书标题标签、抖音镜头、配图、
从哪条复制、下架和推送时间；marketing_optin 居民同意接收商户消息、marketing_push 推送、marketing_event 浏览点击。

接在 0026（D-215 周边好店订单）后面；0024、0025 先合并进 main 的话，照 0026 文件开头的说明改 0026 的 down_revision，
这个文件不用动。

Revision ID: 0027
Revises: 0026
Create Date: 2026-11-11 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | Sequence[str] | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shop_report",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("read_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_shop_report_merchant_id_merchant")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_report")),
        sa.UniqueConstraint("merchant_id", "kind", "start_date", name=op.f("uq_shop_report_merchant_id")),
    )
    with op.batch_alter_table("shop_report", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_report_merchant_id"), ["merchant_id"], unique=False)

    op.create_table(
        "marketing_optin",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_marketing_optin_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_marketing_optin")),
        sa.UniqueConstraint("resident_id", name=op.f("uq_marketing_optin_resident_id")),
    )
    op.create_table(
        "marketing_event",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("content_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["content_id"], ["marketing_content.id"], name=op.f("fk_marketing_event_content_id_marketing_content")
        ),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_marketing_event_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_marketing_event")),
        sa.UniqueConstraint("content_id", "resident_id", "kind", "day", name=op.f("uq_marketing_event_content_id")),
    )
    with op.batch_alter_table("marketing_event", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_marketing_event_content_id"), ["content_id"], unique=False)

    op.create_table(
        "marketing_push",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("content_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("opened_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["content_id"], ["marketing_content.id"], name=op.f("fk_marketing_push_content_id_marketing_content")
        ),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_marketing_push_house_id_house")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_marketing_push_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_marketing_push")),
        sa.UniqueConstraint("content_id", "resident_id", name=op.f("uq_marketing_push_content_id")),
    )
    with op.batch_alter_table("marketing_push", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_marketing_push_content_id"), ["content_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_marketing_push_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_marketing_push_house_id"), ["house_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_marketing_push_resident_id"), ["resident_id"], unique=False)

    with op.batch_alter_table("marketing_content", schema=None) as batch_op:
        batch_op.add_column(sa.Column("tags", sa.JSON(), nullable=False, server_default="[]"))
        batch_op.add_column(sa.Column("shots", sa.JSON(), nullable=False, server_default="[]"))
        batch_op.add_column(sa.Column("image_file_ids", sa.JSON(), nullable=False, server_default="[]"))
        batch_op.add_column(sa.Column("source_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("withdrawn_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("pushed_at", sa.DateTime(), nullable=True))
        batch_op.create_foreign_key(
            batch_op.f("fk_marketing_content_source_id_marketing_content"), "marketing_content", ["source_id"], ["id"]
        )


def downgrade() -> None:
    with op.batch_alter_table("marketing_content", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_marketing_content_source_id_marketing_content"), type_="foreignkey")
        batch_op.drop_column("pushed_at")
        batch_op.drop_column("withdrawn_at")
        batch_op.drop_column("source_id")
        batch_op.drop_column("image_file_ids")
        batch_op.drop_column("shots")
        batch_op.drop_column("tags")

    with op.batch_alter_table("marketing_push", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_marketing_push_resident_id"))
        batch_op.drop_index(batch_op.f("ix_marketing_push_house_id"))
        batch_op.drop_index(batch_op.f("ix_marketing_push_created_at"))
        batch_op.drop_index(batch_op.f("ix_marketing_push_content_id"))

    op.drop_table("marketing_push")
    with op.batch_alter_table("marketing_event", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_marketing_event_content_id"))

    op.drop_table("marketing_event")
    op.drop_table("marketing_optin")
    with op.batch_alter_table("shop_report", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_report_merchant_id"))

    op.drop_table("shop_report")
