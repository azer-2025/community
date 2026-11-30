"""Photo collection campaign for family memories.

Revision ID: 0065
Revises: 0064
"""

import sqlalchemy as sa
from alembic import op

revision = "0065"
down_revision = "0064"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("album_collection") as batch:
        batch.add_column(sa.Column("campaign", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))


def downgrade() -> None:
    with op.batch_alter_table("album_collection") as batch:
        batch.drop_column("campaign")
