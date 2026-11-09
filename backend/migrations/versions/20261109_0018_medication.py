"""用药提醒：同意、药盒识别、药品与用法、提醒计划、服药记录（A2-49）

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-09 01:32:39.018573

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | Sequence[str] | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "medication",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("spec", sa.String(length=60), nullable=False),
        sa.Column("route", sa.String(length=20), nullable=False),
        sa.Column("dose", sa.Float(), nullable=True),
        sa.Column("dose_unit", sa.String(length=10), nullable=False),
        sa.Column("times_per_day", sa.Integer(), nullable=True),
        sa.Column("timing", sa.String(length=20), nullable=False),
        sa.Column("as_needed", sa.Boolean(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("scan_id", sa.Integer(), nullable=True),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("stopped_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_medication_created_by_resident")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_medication_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_medication")),
    )
    with op.batch_alter_table("medication", schema=None) as batch_op:
        batch_op.create_index("ix_medication_resident", ["resident_id", "stopped_at"], unique=False)

    op.create_table(
        "medication_consent",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("agreed_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_medication_consent_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_medication_consent")),
        sa.UniqueConstraint("resident_id", name=op.f("uq_medication_consent_resident_id")),
    )
    op.create_table(
        "medication_plan",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("medication_id", sa.Integer(), nullable=False),
        sa.Column("at", sa.String(length=5), nullable=False),
        sa.Column("dose", sa.Float(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["medication_id"], ["medication.id"], name=op.f("fk_medication_plan_medication_id_medication")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_medication_plan")),
    )
    with op.batch_alter_table("medication_plan", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_medication_plan_medication_id"), ["medication_id"], unique=False)

    op.create_table(
        "medication_scan",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("scanned_by", sa.Integer(), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("medication_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["medication_id"], ["medication.id"], name=op.f("fk_medication_scan_medication_id_medication")
        ),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_medication_scan_resident_id_resident")),
        sa.ForeignKeyConstraint(["scanned_by"], ["resident.id"], name=op.f("fk_medication_scan_scanned_by_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_medication_scan")),
    )
    with op.batch_alter_table("medication_scan", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_medication_scan_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "medication_dose",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("plan_id", sa.Integer(), nullable=False),
        sa.Column("medication_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("due_at", sa.DateTime(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("recorded_at", sa.DateTime(), nullable=True),
        sa.Column("recorded_by", sa.Integer(), nullable=True),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.ForeignKeyConstraint(
            ["medication_id"], ["medication.id"], name=op.f("fk_medication_dose_medication_id_medication")
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"], ["medication_plan.id"], name=op.f("fk_medication_dose_plan_id_medication_plan")
        ),
        sa.ForeignKeyConstraint(["recorded_by"], ["resident.id"], name=op.f("fk_medication_dose_recorded_by_resident")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_medication_dose_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_medication_dose")),
    )
    with op.batch_alter_table("medication_dose", schema=None) as batch_op:
        batch_op.create_index("ix_medication_dose_due", ["resident_id", "due_at"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("medication_dose", schema=None) as batch_op:
        batch_op.drop_index("ix_medication_dose_due")

    op.drop_table("medication_dose")
    with op.batch_alter_table("medication_scan", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_medication_scan_resident_id"))

    op.drop_table("medication_scan")
    with op.batch_alter_table("medication_plan", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_medication_plan_medication_id"))

    op.drop_table("medication_plan")
    op.drop_table("medication_consent")
    with op.batch_alter_table("medication", schema=None) as batch_op:
        batch_op.drop_index("ix_medication_resident")

    op.drop_table("medication")
