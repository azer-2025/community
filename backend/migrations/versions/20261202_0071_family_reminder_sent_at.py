"""Record the send time for the family check-in reminder cooldown.

Revision ID: 0071
Revises: 0070
"""

import sqlalchemy as sa
from alembic import op

revision = "0071"
down_revision = "0070"
branch_labels = None
depends_on = None

TABLE = "resident_family_checkin_reminder"
INDEX = "ix_resident_family_checkin_reminder_sent_at"


def upgrade() -> None:
    # 旧记录只有日期，继续按日去重，无法推算具体发送时间。
    op.add_column(TABLE, sa.Column("sent_at", sa.DateTime(), nullable=True))
    op.create_index(INDEX, TABLE, ["sent_at"])


def downgrade() -> None:
    op.drop_index(INDEX, table_name=TABLE)
    op.drop_column(TABLE, "sent_at")
