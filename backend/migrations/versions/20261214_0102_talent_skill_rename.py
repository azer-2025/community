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
    # 用 JSON 类型读写，SQLite / PostgreSQL 都能跑
    meta = sa.MetaData()
    talent = sa.Table(
        "community_talent",
        meta,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("skills", sa.JSON),
    )
    conn = op.get_bind()
    rows = conn.execute(sa.select(talent.c.id, talent.c.skills)).fetchall()
    for row_id, skills in rows:
        if not isinstance(skills, list) or "repair" not in skills:
            continue
        fixed = ["housekeeping" if s == "repair" else s for s in skills]
        conn.execute(talent.update().where(talent.c.id == row_id).values(skills=fixed))


def downgrade() -> None:
    pass
