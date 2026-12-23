"""物业 AI 事件与一次性确认。"""

import sqlalchemy as sa
from alembic import op

revision = "0111_property_ai"
down_revision = "0110_property_workflows"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "property_ai_event",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("staff_id", sa.Integer, sa.ForeignKey("staff.id"), index=True, nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("payload", sa.JSON, nullable=False),
        sa.Column("consumed", sa.Integer, unique=True),
        sa.Column("created_at", sa.DateTime, nullable=False),
    )


def downgrade():
    op.drop_table("property_ai_event")
