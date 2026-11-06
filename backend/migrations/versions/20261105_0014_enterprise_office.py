"""企业端（企业、部门、成员，A2-38，D-106）与办公助手会议录音（A2-60、A2-61）；上传记录加分片上传编号

Revision ID: 0014
Revises: 0013
Create Date: 2026-11-05 17:47:03

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | Sequence[str] | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "enterprise",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("credit_code", sa.String(length=18), nullable=False),
        sa.Column("address", sa.String(length=200), nullable=False),
        sa.Column("headcount", sa.Integer(), nullable=True),
        sa.Column("industry", sa.String(length=60), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enterprise")),
        sa.UniqueConstraint("credit_code", name=op.f("uq_enterprise_credit_code")),
    )
    op.create_table(
        "enterprise_department",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_enterprise_department_enterprise_id_enterprise")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enterprise_department")),
        sa.UniqueConstraint("enterprise_id", "name", name=op.f("uq_enterprise_department_enterprise_id")),
    )
    op.create_table(
        "enterprise_member",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("department_id", sa.Integer(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["department_id"],
            ["enterprise_department.id"],
            name=op.f("fk_enterprise_member_department_id_enterprise_department"),
        ),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_enterprise_member_enterprise_id_enterprise")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enterprise_member")),
        sa.UniqueConstraint("enterprise_id", "phone", name=op.f("uq_enterprise_member_enterprise_id")),
    )
    with op.batch_alter_table("enterprise_member", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_enterprise_member_phone"), ["phone"], unique=False)

    op.create_table(
        "office_meeting",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("member_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("speakers", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("error", sa.String(length=200), nullable=False),
        sa.Column("audio_key", sa.String(length=200), nullable=False),
        sa.Column("seconds", sa.Float(), nullable=True),
        sa.Column("cost_yuan", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_office_meeting_enterprise_id_enterprise")
        ),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"], name=op.f("fk_office_meeting_file_id_stored_file")),
        sa.ForeignKeyConstraint(
            ["member_id"], ["enterprise_member.id"], name=op.f("fk_office_meeting_member_id_enterprise_member")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_office_meeting")),
        sa.UniqueConstraint("file_id", name=op.f("uq_office_meeting_file_id")),
    )
    with op.batch_alter_table("office_meeting", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_office_meeting_enterprise_id"), ["enterprise_id"], unique=False)
        batch_op.create_index("ix_office_meeting_list", ["member_id", "created_at"], unique=False)

    op.create_table(
        "office_meeting_sentence",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("meeting_id", sa.Integer(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("begin_ms", sa.Integer(), nullable=False),
        sa.Column("end_ms", sa.Integer(), nullable=False),
        sa.Column("speaker", sa.Integer(), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["meeting_id"], ["office_meeting.id"], name=op.f("fk_office_meeting_sentence_meeting_id_office_meeting")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_office_meeting_sentence")),
    )
    with op.batch_alter_table("office_meeting_sentence", schema=None) as batch_op:
        batch_op.create_index("ix_office_meeting_sentence_order", ["meeting_id", "seq"], unique=False)

    with op.batch_alter_table("stored_file", schema=None) as batch_op:
        batch_op.add_column(sa.Column("multipart_id", sa.String(length=200), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("stored_file", schema=None) as batch_op:
        batch_op.drop_column("multipart_id")

    with op.batch_alter_table("office_meeting_sentence", schema=None) as batch_op:
        batch_op.drop_index("ix_office_meeting_sentence_order")

    op.drop_table("office_meeting_sentence")
    with op.batch_alter_table("office_meeting", schema=None) as batch_op:
        batch_op.drop_index("ix_office_meeting_list")
        batch_op.drop_index(batch_op.f("ix_office_meeting_enterprise_id"))

    op.drop_table("office_meeting")
    with op.batch_alter_table("enterprise_member", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_enterprise_member_phone"))

    op.drop_table("enterprise_member")
    op.drop_table("enterprise_department")
    op.drop_table("enterprise")
