"""Add family care duty roster and escalation state.

Revision ID: 0074
Revises: 0073
"""

import sqlalchemy as sa
from alembic import op

revision = "0074"
down_revision = "0073"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "care_pilot",
        sa.Column("accept_timeout_minutes", sa.Integer(), nullable=False, server_default="10"),
    )
    op.create_table(
        "care_duty_shift",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("building_id", sa.Integer(), sa.ForeignKey("building.id", ondelete="CASCADE"), nullable=False),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("ends_at", sa.DateTime(), nullable=False),
        sa.Column("primary_staff_id", sa.Integer(), sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("substitute_staff_id", sa.Integer(), sa.ForeignKey("staff.id")),
        sa.Column("accept_timeout_minutes", sa.Integer(), nullable=False, server_default="10"),
        sa.CheckConstraint("ends_at > starts_at", name="ck_care_duty_shift_positive_duration"),
    )
    op.create_index("ix_care_duty_shift_building_start", "care_duty_shift", ["building_id", "starts_at"])
    with op.batch_alter_table("care_visit") as batch:
        batch.add_column(sa.Column("routed_at", sa.DateTime()))
        batch.add_column(sa.Column("assignment_stage", sa.String(16), nullable=False, server_default="primary"))
        batch.add_column(sa.Column("shift_id", sa.Integer(), sa.ForeignKey("care_duty_shift.id", ondelete="SET NULL")))
        batch.add_column(sa.Column("fallback_prompted_at", sa.DateTime()))
    op.execute(
        sa.text(
            "UPDATE care_visit SET routed_at = "
            "(SELECT ticket.created_at FROM ticket WHERE ticket.id = care_visit.ticket_id) "
            "WHERE routed_at IS NULL"
        )
    )


def downgrade() -> None:
    with op.batch_alter_table("care_visit") as batch:
        batch.drop_column("fallback_prompted_at")
        batch.drop_column("shift_id")
        batch.drop_column("assignment_stage")
        batch.drop_column("routed_at")
    op.drop_index("ix_care_duty_shift_building_start", table_name="care_duty_shift")
    op.drop_table("care_duty_shift")
    with op.batch_alter_table("care_pilot") as batch:
        batch.drop_column("accept_timeout_minutes")
