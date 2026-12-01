"""Add family check-in reminder consent and daily delivery records.

Revision ID: 0069
Revises: 0068
"""

import sqlalchemy as sa
from alembic import op

revision = "0069"
down_revision = "0068"
branch_labels = None
depends_on = None

INVITATION = "resident_family_invitation"
REMINDER = "resident_family_checkin_reminder"


def upgrade() -> None:
    op.add_column(
        INVITATION, sa.Column("allow_checkin_reminder", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.create_table(
        REMINDER,
        sa.Column("sender_key", sa.String(64), primary_key=True),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("elder_id", sa.Integer(), sa.ForeignKey("elder.id", ondelete="CASCADE"), primary_key=True),
    )


def downgrade() -> None:
    op.drop_table(REMINDER)
    with op.batch_alter_table(INVITATION) as batch:
        batch.drop_column("allow_checkin_reminder")
