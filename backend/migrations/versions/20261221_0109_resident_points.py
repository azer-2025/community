"""居民 AI 积分批次及消费流水。"""

import sqlalchemy as sa
from alembic import op

revision = "0109_resident_points"
down_revision = "0108_talent_intro"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "resident_point_entry",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("resident_id", sa.Integer, sa.ForeignKey("resident.id", ondelete="CASCADE"), nullable=False),
        sa.Column("job", sa.String(64), unique=True),
        sa.Column("ref", sa.String(96), nullable=False),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("amount", sa.Integer, nullable=False),
        sa.Column("remaining", sa.Integer, nullable=False),
        sa.Column("expires", sa.DateTime),
        sa.Column("created", sa.DateTime, nullable=False),
        sa.Column("data", sa.JSON, nullable=False),
        sa.UniqueConstraint("resident_id", "ref"),
    )


def downgrade():
    op.drop_table("resident_point_entry")
