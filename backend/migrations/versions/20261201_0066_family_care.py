"""Demo-only family care grants, ticket scopes and resident audit records.

Revision ID: 0066
Revises: 0065
Create Date: 2026-12-01 09:42:19.497238

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0066"
down_revision: str | Sequence[str] | None = "0065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("elder") as batch_op:
        batch_op.add_column(sa.Column("last_checkin_source", sa.String(24), server_default="", nullable=False))
    op.create_table(
        "care_access",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("elder_id", sa.Integer(), nullable=False),
        sa.Column("actor_id", sa.Integer(), nullable=False),
        sa.Column("actor_name", sa.String(length=40), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("reference", sa.String(length=25), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["elder_id"], ["elder.id"], name=op.f("fk_care_access_elder_id_elder"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_care_access")),
    )
    with op.batch_alter_table("care_access", schema=None) as batch_op:
        batch_op.create_index("ix_care_access_elder_id_id", ["elder_id", "id"], unique=False)

    op.create_table(
        "care_grant",
        sa.Column("elder_id", sa.Integer(), nullable=False),
        sa.Column("family_id", sa.Integer(), nullable=False),
        sa.Column("contact_id", sa.Integer(), nullable=False),
        sa.Column("elder_house", sa.Integer(), nullable=False),
        sa.Column("elder_group", sa.String(length=10), nullable=False),
        sa.Column("family_house", sa.Integer(), nullable=False),
        sa.Column("family_group", sa.String(length=10), nullable=False),
        sa.Column("view_checkin", sa.Boolean(), nullable=False),
        sa.Column("request_visit", sa.Boolean(), nullable=False),
        sa.Column("visit_version", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["elder_id"], ["elder.id"], name=op.f("fk_care_grant_elder_id_elder"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["family_id"], ["resident.id"], name=op.f("fk_care_grant_family_id_resident"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("elder_id", "family_id", name=op.f("pk_care_grant")),
    )
    op.create_table(
        "care_visit",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("elder_id", sa.Integer(), nullable=False),
        sa.Column("ticket_id", sa.Integer(), nullable=False),
        sa.Column("staff_id", sa.Integer(), nullable=False),
        sa.Column("arrived_at", sa.DateTime(), nullable=True),
        sa.Column("outcome", sa.String(length=20), nullable=False),
        sa.Column("handoff", sa.String(length=120), nullable=False),
        sa.ForeignKeyConstraint(["elder_id"], ["elder.id"], name=op.f("fk_care_visit_elder_id_elder")),
        sa.ForeignKeyConstraint(["staff_id"], ["staff.id"], name=op.f("fk_care_visit_staff_id_staff")),
        sa.ForeignKeyConstraint(
            ["ticket_id"], ["ticket.id"], name=op.f("fk_care_visit_ticket_id_ticket"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_care_visit")),
        sa.UniqueConstraint("ticket_id", name=op.f("uq_care_visit_ticket_id")),
    )
    with op.batch_alter_table("care_visit", schema=None) as batch_op:
        batch_op.create_index(
            "uq_care_visit_open_elder",
            ["elder_id"],
            unique=True,
            sqlite_where=sa.text("outcome = ''"),
            postgresql_where=sa.text("outcome = ''"),
        )

    op.create_table(
        "care_submission",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("visit_id", sa.Integer(), nullable=False),
        sa.Column("family_id", sa.Integer(), nullable=False),
        sa.Column("grant_version", sa.Integer(), nullable=False),
        sa.Column("request_key", sa.String(length=48), nullable=False),
        sa.Column("explanation", sa.String(length=120), nullable=False),
        sa.ForeignKeyConstraint(
            ["family_id"], ["resident.id"], name=op.f("fk_care_submission_family_id_resident"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"], ["care_visit.id"], name=op.f("fk_care_submission_visit_id_care_visit"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_care_submission")),
    )
    with op.batch_alter_table("care_submission", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_care_submission_family_id"), ["family_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_care_submission_visit_id"), ["visit_id"], unique=False)
        batch_op.create_index("uq_care_submission_family_key", ["family_id", "request_key"], unique=True)


def downgrade() -> None:
    with op.batch_alter_table("care_submission", schema=None) as batch_op:
        batch_op.drop_index("uq_care_submission_family_key")
        batch_op.drop_index(batch_op.f("ix_care_submission_visit_id"))
        batch_op.drop_index(batch_op.f("ix_care_submission_family_id"))

    op.drop_table("care_submission")
    with op.batch_alter_table("care_visit", schema=None) as batch_op:
        batch_op.drop_index(
            "uq_care_visit_open_elder", sqlite_where=sa.text("outcome = ''"), postgresql_where=sa.text("outcome = ''")
        )

    op.drop_table("care_visit")
    op.drop_table("care_grant")
    op.execute("DELETE FROM ticket_event WHERE ticket_id IN (SELECT id FROM ticket WHERE source = 'familycare')")
    op.execute("DELETE FROM ticket WHERE source = 'familycare'")
    op.execute("DELETE FROM notify_message WHERE biz = 'family_care'")
    with op.batch_alter_table("care_access", schema=None) as batch_op:
        batch_op.drop_index("ix_care_access_elder_id_id")

    op.drop_table("care_access")
    with op.batch_alter_table("elder") as batch_op:
        batch_op.drop_column("last_checkin_source")
