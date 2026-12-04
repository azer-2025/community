"""Add complaints, health archives and learning plans."""

import sqlalchemy as sa
from alembic import op

revision = "0088_family_services"
down_revision = "0087_family_plan"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "complaint",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("no", sa.String(length=24), nullable=True, unique=True),
        sa.Column("house_id", sa.Integer(), sa.ForeignKey("house.id", ondelete="CASCADE"), nullable=False),
        sa.Column("resident_id", sa.Integer(), sa.ForeignKey("resident.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reply", sa.Text(), nullable=False),
        sa.Column("reply_by", sa.Integer(), sa.ForeignKey("staff.id"), nullable=True),
        sa.Column("request_key", sa.String(length=48), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("replied_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("resident_id", "request_key", name="uq_complaint_request_key"),
    )
    op.create_index("ix_complaint_status_updated", "complaint", ["status", "updated_at", "id"])
    op.create_table(
        "complaint_event",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("complaint_id", sa.Integer(), sa.ForeignKey("complaint.id", ondelete="CASCADE"), nullable=False),
        sa.Column("actor", sa.String(length=40), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_complaint_event_case", "complaint_event", ["complaint_id", "id"])
    op.create_table(
        "resident_health_archive",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "resident_id",
            sa.Integer(),
            sa.ForeignKey("resident.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("birth_date", sa.Date(), nullable=True),
        sa.Column("sex", sa.String(length=10), nullable=False),
        sa.Column("height_cm", sa.Float(), nullable=True),
        sa.Column("weight_kg", sa.Float(), nullable=True),
        sa.Column("blood_type", sa.String(length=5), nullable=False),
        sa.Column("allergies", sa.String(length=500), nullable=False),
        sa.Column("conditions", sa.String(length=800), nullable=False),
        sa.Column("medications", sa.String(length=800), nullable=False),
        sa.Column("emergency_contact", sa.String(length=80), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "learning_plan",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "child_id",
            sa.Integer(),
            sa.ForeignKey("child_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("goal", sa.String(length=500), nullable=False),
        sa.Column("deadline", sa.Date(), nullable=False),
        sa.Column("daily_minutes", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_learning_plan_child_updated", "learning_plan", ["child_id", "updated_at", "id"])


def downgrade() -> None:
    op.drop_index("ix_learning_plan_child_updated", table_name="learning_plan")
    op.drop_table("learning_plan")
    op.drop_table("resident_health_archive")
    op.drop_index("ix_complaint_event_case", table_name="complaint_event")
    op.drop_table("complaint_event")
    op.drop_index("ix_complaint_status_updated", table_name="complaint")
    op.drop_table("complaint")
