"""Add verified resident family invitations.

Revision ID: 0067
Revises: 0066
"""

import sqlalchemy as sa
from alembic import op

revision = "0067"
down_revision = "0066"
branch_labels = None
depends_on = None

TABLE = "resident_family_invitation"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("inviter_id", sa.Integer(), sa.ForeignKey("resident.id", ondelete="CASCADE"), nullable=False),
        sa.Column("inviter_phone", sa.String(20), nullable=False),
        sa.Column("inviter_house", sa.Integer(), nullable=False),
        sa.Column("invitee_phone", sa.String(20), nullable=False),
        sa.Column("member_id", sa.Integer(), sa.ForeignKey("resident.id", ondelete="CASCADE")),
        sa.Column("member_house", sa.Integer()),
        sa.Column("share_checkin", sa.Boolean(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked_at", sa.DateTime()),
    )
    op.create_index(op.f("ix_resident_family_invitation_member_id"), TABLE, ["member_id"])
    op.create_index(
        "uq_resident_family_open",
        TABLE,
        ["inviter_id", "invitee_phone"],
        unique=True,
        sqlite_where=sa.text("revoked_at IS NULL"),
        postgresql_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table(TABLE)
