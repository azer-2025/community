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
    # 旧帖子举报复制成 target_type=post（重复的跳过）
    op.execute(
        sa.text(
            "INSERT INTO community_target_report (target_type, target_id, resident_id, reason, created_at) "
            "SELECT 'post', post_id, resident_id, reason, created_at FROM community_report "
            "WHERE NOT EXISTS (SELECT 1 FROM community_target_report t "
            "WHERE t.target_type = 'post' AND t.target_id = community_report.post_id "
            "AND t.resident_id = community_report.resident_id)"
        )
    )


def downgrade() -> None:
    # 旧表保留（只复制不删除），回滚时把复制过去的数据删掉即可
    op.execute(sa.text("DELETE FROM community_target_report WHERE target_type = 'post'"))
    # 兜底：老迁移降级时会删这个索引，PG 上先确保它还在（幂等）
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_community_report_post_id ON community_report (post_id)"))
