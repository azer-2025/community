"""老达人的 repair 技能改名为 housekeeping（D-309）

Revision ID: 0102
Revises: 0101_favorite
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0102_talent_skill_rename"
down_revision: str | Sequence[str] | None = "0101_favorite"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE community_talent "
            "SET skills = REPLACE(skills::text, '"repair"', '"housekeeping"')::json "
            "WHERE skills::text LIKE '%repair%'"
        )
    )


def downgrade() -> None:
    pass
