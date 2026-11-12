"""居民端健康四项（D-133）：慢病管理 chronic_reading / chronic_device / chronic_followup，报告解读 report，
康复训练 rehab_plan / rehab_session / rehab_share，健身教练 fitness_profile / fitness_plan / fitness_checkin / fitness_form / fitness_venue。

只新建表，不动已有表。编号 0048 先接 0045，合并时由总负责人串进迁移链。

Revision ID: 0048
Revises: 0045
Create Date: 2026-11-12 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0048"
down_revision: str | Sequence[str] | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fitness_venue",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("address", sa.String(length=80), nullable=False),
        sa.Column("hours", sa.String(length=40), nullable=False),
        sa.Column("price", sa.String(length=40), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("distance_m", sa.Integer(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("intro", sa.String(length=200), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fitness_venue")),
    )
    op.create_table(
        "chronic_device",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("sn", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("bound_by", sa.Integer(), nullable=False),
        sa.Column("bound_at", sa.DateTime(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["bound_by"], ["resident.id"], name=op.f("fk_chronic_device_bound_by_resident")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_chronic_device_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chronic_device")),
        sa.UniqueConstraint("sn", name=op.f("uq_chronic_device_sn")),
    )
    with op.batch_alter_table("chronic_device", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_chronic_device_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "chronic_followup",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("doctor", sa.String(length=20), nullable=False),
        sa.Column("team", sa.String(length=40), nullable=False),
        sa.Column("way", sa.String(length=10), nullable=False),
        sa.Column("visited_on", sa.Date(), nullable=False),
        sa.Column("findings", sa.Text(), nullable=False),
        sa.Column("advice", sa.Text(), nullable=False),
        sa.Column("next_on", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_chronic_followup_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chronic_followup")),
    )
    with op.batch_alter_table("chronic_followup", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_chronic_followup_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "chronic_reading",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("value", sa.Float(), nullable=False),
        sa.Column("value2", sa.Float(), nullable=True),
        sa.Column("pulse", sa.Integer(), nullable=True),
        sa.Column("context", sa.String(length=12), nullable=False),
        sa.Column("measured_at", sa.DateTime(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("device_sn", sa.String(length=40), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("level_name", sa.String(length=20), nullable=False),
        sa.Column("note", sa.String(length=100), nullable=False),
        sa.Column("recorded_by", sa.Integer(), nullable=True),
        sa.Column("notified", sa.Integer(), nullable=False),
        sa.Column("family_told", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["recorded_by"], ["resident.id"], name=op.f("fk_chronic_reading_recorded_by_resident")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_chronic_reading_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chronic_reading")),
    )
    with op.batch_alter_table("chronic_reading", schema=None) as batch_op:
        batch_op.create_index("ix_chronic_reading_resident", ["resident_id", "kind", "measured_at"], unique=False)

    op.create_table(
        "fitness_form",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("exercise", sa.String(length=20), nullable=False),
        sa.Column("photos", sa.Integer(), nullable=False),
        sa.Column("advice", sa.JSON(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_fitness_form_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fitness_form")),
    )
    with op.batch_alter_table("fitness_form", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fitness_form_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "fitness_plan",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("weeks", sa.JSON(), nullable=False),
        sa.Column("profile", sa.JSON(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_fitness_plan_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fitness_plan")),
    )
    with op.batch_alter_table("fitness_plan", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fitness_plan_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "fitness_profile",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("goal", sa.String(length=12), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.Column("days_per_week", sa.Integer(), nullable=False),
        sa.Column("equipment", sa.JSON(), nullable=False),
        sa.Column("limits", sa.String(length=100), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_fitness_profile_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fitness_profile")),
        sa.UniqueConstraint("resident_id", name=op.f("uq_fitness_profile_resident_id")),
    )
    op.create_table(
        "rehab_plan",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("program", sa.String(length=20), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("stopped_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_rehab_plan_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rehab_plan")),
    )
    with op.batch_alter_table("rehab_plan", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_rehab_plan_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "report",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("uploaded_by", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("hospital", sa.String(length=60), nullable=False),
        sa.Column("report_date", sa.Date(), nullable=True),
        sa.Column("pages", sa.Integer(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("rechecks", sa.JSON(), nullable=False),
        sa.Column("urgent", sa.Boolean(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_report_resident_id_resident")),
        sa.ForeignKeyConstraint(["uploaded_by"], ["resident.id"], name=op.f("fk_report_uploaded_by_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report")),
    )
    with op.batch_alter_table("report", schema=None) as batch_op:
        batch_op.create_index("ix_report_resident", ["resident_id", "created_at"], unique=False)

    op.create_table(
        "fitness_checkin",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("plan_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("week", sa.Integer(), nullable=False),
        sa.Column("day", sa.Integer(), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("feel", sa.String(length=10), nullable=False),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["plan_id"], ["fitness_plan.id"], name=op.f("fk_fitness_checkin_plan_id_fitness_plan")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_fitness_checkin_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fitness_checkin")),
        sa.UniqueConstraint("plan_id", "week", "day", name=op.f("uq_fitness_checkin_plan_id")),
    )
    with op.batch_alter_table("fitness_checkin", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_fitness_checkin_plan_id"), ["plan_id"], unique=False)

    op.create_table(
        "rehab_session",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("plan_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("exercises", sa.JSON(), nullable=False),
        sa.Column("complete", sa.Boolean(), nullable=False),
        sa.Column("seconds", sa.Integer(), nullable=False),
        sa.Column("pain", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["plan_id"], ["rehab_plan.id"], name=op.f("fk_rehab_session_plan_id_rehab_plan")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_rehab_session_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rehab_session")),
    )
    with op.batch_alter_table("rehab_session", schema=None) as batch_op:
        batch_op.create_index("ix_rehab_session_plan", ["plan_id", "day"], unique=False)

    op.create_table(
        "rehab_share",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("plan_id", sa.Integer(), nullable=False),
        sa.Column("token", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["plan_id"], ["rehab_plan.id"], name=op.f("fk_rehab_share_plan_id_rehab_plan")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rehab_share")),
        sa.UniqueConstraint("token", name=op.f("uq_rehab_share_token")),
    )
    with op.batch_alter_table("rehab_share", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_rehab_share_plan_id"), ["plan_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("rehab_share", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_rehab_share_plan_id"))

    op.drop_table("rehab_share")
    with op.batch_alter_table("rehab_session", schema=None) as batch_op:
        batch_op.drop_index("ix_rehab_session_plan")

    op.drop_table("rehab_session")
    with op.batch_alter_table("fitness_checkin", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fitness_checkin_plan_id"))

    op.drop_table("fitness_checkin")
    with op.batch_alter_table("report", schema=None) as batch_op:
        batch_op.drop_index("ix_report_resident")

    op.drop_table("report")
    with op.batch_alter_table("rehab_plan", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_rehab_plan_resident_id"))

    op.drop_table("rehab_plan")
    op.drop_table("fitness_profile")
    with op.batch_alter_table("fitness_plan", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fitness_plan_resident_id"))

    op.drop_table("fitness_plan")
    with op.batch_alter_table("fitness_form", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_fitness_form_resident_id"))

    op.drop_table("fitness_form")
    with op.batch_alter_table("chronic_reading", schema=None) as batch_op:
        batch_op.drop_index("ix_chronic_reading_resident")

    op.drop_table("chronic_reading")
    with op.batch_alter_table("chronic_followup", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_chronic_followup_resident_id"))

    op.drop_table("chronic_followup")
    with op.batch_alter_table("chronic_device", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_chronic_device_resident_id"))

    op.drop_table("chronic_device")
    op.drop_table("fitness_venue")
