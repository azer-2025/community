"""达人聊天已读（D-322）

Revision ID: 0106
Revises: 0105_signup_waitlist
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0106_talent_message_read"
down_revision: str | Sequence[str] | None = "0105_signup_waitlist"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("community_talent_message", sa.Column("read_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("community_talent_message", "read_at")
