"""帖子举报并入统一举报表（D-324）

Revision ID: 0107
Revises: 0106_talent_message_read
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0107_merge_post_reports"
down_revision: str | Sequence[str] | None = "0106_talent_message_read"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 旧帖子举报复制成 target_type=post（重复的跳过），然后删掉旧表（D-324）
    op.execute(
        sa.text(
            "INSERT INTO community_target_report (target_type, target_id, resident_id, reason, created_at) "
            "SELECT 'post', post_id, resident_id, reason, created_at FROM community_report "
            "WHERE NOT EXISTS (SELECT 1 FROM community_target_report t "
            "WHERE t.target_type = 'post' AND t.target_id = community_report.post_id "
            "AND t.resident_id = community_report.resident_id)"
        )
    )
    op.drop_table("community_report")


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM community_target_report WHERE target_type = 'post'"))
    op.create_table(
        "community_report",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("post_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["post_id"], ["community_post.id"], name="fk_community_report_post_id_community_post"),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name="fk_community_report_resident_id_resident"),
        sa.PrimaryKeyConstraint("id", name="pk_community_report"),
        sa.UniqueConstraint("post_id", "resident_id", name="uq_community_report"),
    )
    op.create_index("ix_community_report_post_id", "community_report", ["post_id"], unique=False)
