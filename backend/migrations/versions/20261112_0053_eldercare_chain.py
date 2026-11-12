"""银发守护呼救链路与报平安（D-138）：告警记来源、家属确认、升级时间；老人档案记报平安时间、第一段提醒、外出暂停、设备心跳与电量。

Revision ID: 0053
Revises: 0052
Create Date: 2026-11-12 23:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0053"
down_revision: str | Sequence[str] | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("alert") as batch_op:
        batch_op.add_column(sa.Column("source", sa.String(length=20), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("acked_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("acked_by", sa.String(length=40), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("ack_action", sa.String(length=20), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("escalated_at", sa.DateTime(), nullable=True))
    with op.batch_alter_table("elder") as batch_op:
        batch_op.add_column(sa.Column("last_checkin_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("checkin_reminded_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("away_from", sa.Date(), nullable=True))
        batch_op.add_column(sa.Column("away_to", sa.Date(), nullable=True))
        batch_op.add_column(sa.Column("away_note", sa.String(length=60), nullable=False, server_default=""))
        batch_op.add_column(sa.Column("device_seen_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("device_battery", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("elder") as batch_op:
        for col in (
            "device_battery",
            "device_seen_at",
            "away_note",
            "away_to",
            "away_from",
            "checkin_reminded_at",
            "last_checkin_at",
        ):
            batch_op.drop_column(col)
    with op.batch_alter_table("alert") as batch_op:
        for col in ("escalated_at", "ack_action", "acked_by", "acked_at", "source"):
            batch_op.drop_column(col)
