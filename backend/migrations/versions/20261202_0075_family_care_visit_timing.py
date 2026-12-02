"""Record the source of each family care visit transition.

Revision ID: 0075
Revises: 0074
"""

import sqlalchemy as sa
from alembic import op

revision = "0075"
down_revision = "0074"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("care_visit") as batch:
        batch.add_column(sa.Column("accepted_backfilled", sa.Boolean()))
        batch.add_column(sa.Column("arrived_backfilled", sa.Boolean()))
        batch.add_column(sa.Column("replied_backfilled", sa.Boolean()))


def downgrade() -> None:
    with op.batch_alter_table("care_visit") as batch:
        batch.drop_column("replied_backfilled")
        batch.drop_column("arrived_backfilled")
        batch.drop_column("accepted_backfilled")
