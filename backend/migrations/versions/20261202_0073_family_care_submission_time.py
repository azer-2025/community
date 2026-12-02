"""Store the submission time of family care visit notes.

Revision ID: 0073
Revises: 0072
"""

import sqlalchemy as sa
from alembic import op

revision = "0073"
down_revision = "0072"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 旧提交保留原顺序，实际提交时间未知。
    op.add_column("care_submission", sa.Column("submitted_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("care_submission", "submitted_at")
