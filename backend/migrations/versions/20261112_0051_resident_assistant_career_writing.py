"""居民端补齐服务（D-136）：私人助理 assistant_item、assistant_draft；求职 career_resume、career_review、career_job、
career_application、career_interview；写作翻译 writing_record。

编号 0051 是总负责人分配的，合并时串进迁移链。

Revision ID: 0051
Revises: 0045
Create Date: 2026-11-12 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0051"
down_revision: str | Sequence[str] | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "career_job",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("category", sa.String(length=10), nullable=False),
        sa.Column("salary_min", sa.Integer(), nullable=True),
        sa.Column("salary_max", sa.Integer(), nullable=True),
        sa.Column("headcount", sa.Integer(), nullable=False),
        sa.Column("education", sa.String(length=10), nullable=False),
        sa.Column("experience", sa.String(length=20), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("requirements", sa.Text(), nullable=False),
        sa.Column("open", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_career_job_enterprise_id_enterprise")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_job")),
    )
    with op.batch_alter_table("career_job", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_career_job_enterprise_id"), ["enterprise_id"], unique=False)

    op.create_table(
        "assistant_draft",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("scene", sa.String(length=20), nullable=False),
        sa.Column("tone", sa.String(length=10), nullable=False),
        sa.Column("to", sa.String(length=40), nullable=False),
        sa.Column("points", sa.Text(), nullable=False),
        sa.Column("subject", sa.String(length=100), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_assistant_draft_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_assistant_draft")),
    )
    with op.batch_alter_table("assistant_draft", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_assistant_draft_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "assistant_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("day", sa.Date(), nullable=True),
        sa.Column("start_at", sa.DateTime(), nullable=True),
        sa.Column("end_at", sa.DateTime(), nullable=True),
        sa.Column("remind_before", sa.Integer(), nullable=True),
        sa.Column("remind_at", sa.DateTime(), nullable=True),
        sa.Column("reminded_at", sa.DateTime(), nullable=True),
        sa.Column("done", sa.Boolean(), nullable=False),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.Column("said", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_assistant_item_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_assistant_item")),
    )
    with op.batch_alter_table("assistant_item", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_assistant_item_remind_at"), ["remind_at"], unique=False)
        batch_op.create_index("ix_assistant_item_resident_day", ["resident_id", "day"], unique=False)

    op.create_table(
        "career_application",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("job_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("resume", sa.Text(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["job_id"], ["career_job.id"], name=op.f("fk_career_application_job_id_career_job")),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_career_application_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_application")),
        sa.UniqueConstraint("job_id", "resident_id", name="uq_career_application"),
    )
    with op.batch_alter_table("career_application", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_career_application_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "career_interview",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("job_id", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("turns", sa.JSON(), nullable=False),
        sa.Column("score", sa.Integer(), nullable=True),
        sa.Column("summary", sa.JSON(), nullable=False),
        sa.Column("finished_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["job_id"], ["career_job.id"], name=op.f("fk_career_interview_job_id_career_job")),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_career_interview_resident_id_resident")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_interview")),
    )
    with op.batch_alter_table("career_interview", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_career_interview_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "career_resume",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_career_resume_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_resume")),
        sa.UniqueConstraint("resident_id", name=op.f("uq_career_resume_resident_id")),
    )
    op.create_table(
        "career_review",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("target", sa.String(length=40), nullable=False),
        sa.Column("original", sa.Text(), nullable=False),
        sa.Column("score", sa.Integer(), nullable=False),
        sa.Column("summary", sa.String(length=300), nullable=False),
        sa.Column("suggestions", sa.JSON(), nullable=False),
        sa.Column("rewritten", sa.Text(), nullable=False),
        sa.Column("adopted", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_career_review_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_career_review")),
    )
    with op.batch_alter_table("career_review", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_career_review_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "writing_record",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=10), nullable=False),
        sa.Column("scene", sa.String(length=20), nullable=False),
        sa.Column("tone", sa.String(length=10), nullable=False),
        sa.Column("source_lang", sa.String(length=10), nullable=False),
        sa.Column("target_lang", sa.String(length=10), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("result", sa.Text(), nullable=False),
        sa.Column("changes", sa.JSON(), nullable=False),
        sa.Column("from_photo", sa.Boolean(), nullable=False),
        sa.Column("tokens", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_writing_record_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_writing_record")),
    )
    with op.batch_alter_table("writing_record", schema=None) as batch_op:
        batch_op.create_index("ix_writing_record_resident", ["resident_id", "created_at"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("writing_record", schema=None) as batch_op:
        batch_op.drop_index("ix_writing_record_resident")

    op.drop_table("writing_record")
    with op.batch_alter_table("career_review", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_career_review_resident_id"))

    op.drop_table("career_review")
    op.drop_table("career_resume")
    with op.batch_alter_table("career_interview", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_career_interview_resident_id"))

    op.drop_table("career_interview")
    with op.batch_alter_table("career_application", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_career_application_resident_id"))

    op.drop_table("career_application")
    with op.batch_alter_table("assistant_item", schema=None) as batch_op:
        batch_op.drop_index("ix_assistant_item_resident_day")
        batch_op.drop_index(batch_op.f("ix_assistant_item_remind_at"))

    op.drop_table("assistant_item")
    with op.batch_alter_table("assistant_draft", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_assistant_draft_resident_id"))

    op.drop_table("assistant_draft")
    with op.batch_alter_table("career_job", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_career_job_enterprise_id"))

    op.drop_table("career_job")
