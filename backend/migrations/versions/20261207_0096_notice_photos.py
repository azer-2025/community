"""活动/通知封面图（D-262）

Revision ID: 0096
Revises: 0095_wechat_web_prepay
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0096_notice_photos"
down_revision: str | Sequence[str] | None = "0095_wechat_web_prepay"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("notice", sa.Column("photos", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("notice", "photos")
