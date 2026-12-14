"""活动候补（D-319）

Revision ID: 0105
Revises: 0104_order_price
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0105_signup_waitlist"
down_revision: str | Sequence[str] | None = "0104_order_price"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("signup", sa.Column("waitlisted", sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    op.drop_column("signup", "waitlisted")
