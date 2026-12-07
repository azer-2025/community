"""Create shared household plans."""

import sqlalchemy as sa
from alembic import op

revision = "0087_family_plan"
down_revision = "0086_ai_conversation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "family_plan",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("house_id", sa.Integer(), sa.ForeignKey("house.id", ondelete="CASCADE"), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("plan_on", sa.Date(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("request_key", sa.String(length=48), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("updated_by", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("house_id", "house_group", "request_key", name="uq_family_plan_request_key"),
    )
    op.create_index(
        "ix_family_plan_home_date",
        "family_plan",
        ["house_id", "house_group", "plan_on", "id"],
    )


def downgrade() -> None:
    op.drop_index("ix_family_plan_home_date", table_name="family_plan")
    op.drop_table("family_plan")
