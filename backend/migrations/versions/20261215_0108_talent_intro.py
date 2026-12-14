"""老达人简介里的「水电维修」改成保洁收纳（D-325）

Revision ID: 0108
Revises: 0107_merge_post_reports
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0108_talent_intro"
down_revision: str | Sequence[str] | None = "0107_merge_post_reports"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(sa.text("UPDATE community_talent SET intro = '保洁收纳 5 年，可上门整理' WHERE intro LIKE '%水电维修%'"))


def downgrade() -> None:
    pass
