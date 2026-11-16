"""居民端老人陪伴、心理陪伴、法律咨询（D-134）：companion_*、mind_*、legal_* 共 12 张表。

Revision ID: 0049
Revises: 0048
Create Date: 2026-11-12 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0049"
down_revision: str | Sequence[str] | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "companion_opera",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("genre", sa.String(length=20), nullable=False),
        sa.Column("intro", sa.String(length=300), nullable=False),
        sa.Column("link", sa.String(length=300), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_companion_opera")),
    )
    op.create_table(
        "companion_alert",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("mood", sa.String(length=10), nullable=False),
        sa.Column("told", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_companion_alert_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_companion_alert")),
    )
    with op.batch_alter_table("companion_alert", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_companion_alert_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "companion_message",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("elder_id", sa.Integer(), nullable=False),
        sa.Column("from_id", sa.Integer(), nullable=False),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.Column("audio_key", sa.String(length=200), nullable=False),
        sa.Column("audio_type", sa.String(length=40), nullable=False),
        sa.Column("seconds", sa.Integer(), nullable=False),
        sa.Column("played_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["elder_id"], ["resident.id"], name=op.f("fk_companion_message_elder_id_resident")),
        sa.ForeignKeyConstraint(["from_id"], ["resident.id"], name=op.f("fk_companion_message_from_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_companion_message")),
    )
    with op.batch_alter_table("companion_message", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_companion_message_elder_id"), ["elder_id"], unique=False)

    op.create_table(
        "companion_paper",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_companion_paper_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_companion_paper")),
        sa.UniqueConstraint("resident_id", "day", name=op.f("uq_companion_paper_resident_id")),
    )
    op.create_table(
        "companion_turn",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("mood", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_companion_turn_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_companion_turn")),
    )
    with op.batch_alter_table("companion_turn", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_companion_turn_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_companion_turn_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "legal_case",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("scene", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_legal_case_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_legal_case")),
    )
    with op.batch_alter_table("legal_case", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_legal_case_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "legal_doc",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("template", sa.String(length=20), nullable=False),
        sa.Column("fields", sa.JSON(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_legal_doc_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_legal_doc")),
    )
    with op.batch_alter_table("legal_doc", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_legal_doc_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "mind_referral",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("prefer", sa.String(length=60), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_mind_referral_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mind_referral")),
    )
    with op.batch_alter_table("mind_referral", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_mind_referral_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "mind_test",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("scale", sa.String(length=10), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("score", sa.Integer(), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("high_risk", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_mind_test_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mind_test")),
    )
    with op.batch_alter_table("mind_test", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_mind_test_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "mind_turn",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("risk", sa.String(length=10), nullable=False),
        sa.Column("risk_by", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_mind_turn_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mind_turn")),
    )
    with op.batch_alter_table("mind_turn", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_mind_turn_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "legal_booking",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("scene", sa.String(length=10), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("slot", sa.String(length=20), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("case_id", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["case_id"], ["legal_case.id"], name=op.f("fk_legal_booking_case_id_legal_case"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_legal_booking_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_legal_booking")),
    )
    with op.batch_alter_table("legal_booking", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_legal_booking_day"), ["day"], unique=False)
        batch_op.create_index(batch_op.f("ix_legal_booking_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "legal_turn",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("case_id", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("laws", sa.JSON(), nullable=False),
        sa.Column("steps", sa.JSON(), nullable=False),
        sa.Column("urgent", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["case_id"], ["legal_case.id"], name=op.f("fk_legal_turn_case_id_legal_case")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_legal_turn")),
    )
    with op.batch_alter_table("legal_turn", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_legal_turn_case_id"), ["case_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("legal_turn", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_legal_turn_case_id"))

    op.drop_table("legal_turn")
    with op.batch_alter_table("legal_booking", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_legal_booking_resident_id"))
        batch_op.drop_index(batch_op.f("ix_legal_booking_day"))

    op.drop_table("legal_booking")
    with op.batch_alter_table("mind_turn", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_mind_turn_resident_id"))

    op.drop_table("mind_turn")
    with op.batch_alter_table("mind_test", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_mind_test_resident_id"))

    op.drop_table("mind_test")
    with op.batch_alter_table("mind_referral", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_mind_referral_resident_id"))

    op.drop_table("mind_referral")
    with op.batch_alter_table("legal_doc", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_legal_doc_resident_id"))

    op.drop_table("legal_doc")
    with op.batch_alter_table("legal_case", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_legal_case_resident_id"))

    op.drop_table("legal_case")
    with op.batch_alter_table("companion_turn", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_companion_turn_resident_id"))
        batch_op.drop_index(batch_op.f("ix_companion_turn_created_at"))

    op.drop_table("companion_turn")
    op.drop_table("companion_paper")
    with op.batch_alter_table("companion_message", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_companion_message_elder_id"))

    op.drop_table("companion_message")
    with op.batch_alter_table("companion_alert", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_companion_alert_resident_id"))

    op.drop_table("companion_alert")
    op.drop_table("companion_opera")
