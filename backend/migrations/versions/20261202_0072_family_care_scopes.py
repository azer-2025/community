"""Add the four new family care consent scopes, off for existing grants.

Revision ID: 0072
Revises: 0071
"""

import sqlalchemy as sa
from alembic import op

revision = "0072"
down_revision = "0071"
branch_labels = None
depends_on = None

NEW_SCOPES = ("medication_rate", "medication_name", "chronic", "security")
EXISTING_SCOPES = ("view_checkin", "request_visit")


def upgrade() -> None:
    with op.batch_alter_table("care_grant") as batch:
        for field in EXISTING_SCOPES:
            batch.alter_column(field, existing_type=sa.Boolean(), server_default=sa.false(), existing_nullable=False)
        for field in NEW_SCOPES:
            batch.add_column(sa.Column(field, sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("care_grant") as batch:
        for field in NEW_SCOPES:
            batch.drop_column(field)
        for field in EXISTING_SCOPES:
            batch.alter_column(field, existing_type=sa.Boolean(), server_default=None, existing_nullable=False)
