"""Persist family care pilot scope and harden active invitations.

Revision ID: 0070
Revises: 0069
"""

from datetime import timedelta

import sqlalchemy as sa
from alembic import op

revision = "0070"
down_revision = "0069"
branch_labels = None
depends_on = None

INVITATION = "resident_family_invitation"
INVITER_INDEX = "ix_resident_family_inviter_created"
GROUP = {"业主": "owner", "家属": "owner", "租户": "tenant"}


def upgrade() -> None:
    op.create_table(
        "care_pilot",
        sa.Column("building_id", sa.Integer(), sa.ForeignKey("building.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("service_hours", sa.String(80), nullable=False),
        sa.Column("duty_phone", sa.String(24), nullable=False),
        sa.Column("duty_staff_id", sa.Integer(), sa.ForeignKey("staff.id"), nullable=False),
    )
    op.add_column("care_grant", sa.Column("invitation_id", sa.String(32)))
    op.add_column(INVITATION, sa.Column("created_at", sa.DateTime()))
    op.add_column(INVITATION, sa.Column("inviter_group", sa.String(10)))
    op.add_column(INVITATION, sa.Column("member_group", sa.String(10)))
    invitations = sa.table(
        INVITATION,
        sa.column("id", sa.String()),
        sa.column("inviter_id", sa.Integer()),
        sa.column("member_id", sa.Integer()),
        sa.column("expires_at", sa.DateTime()),
        sa.column("created_at", sa.DateTime()),
        sa.column("inviter_group", sa.String()),
        sa.column("member_group", sa.String()),
    )
    resident = sa.table("resident", sa.column("id", sa.Integer()), sa.column("relation", sa.String()))
    connection = op.get_bind()
    groups = {rid: GROUP.get(relation, "") for rid, relation in connection.execute(sa.select(resident))}
    for row in connection.execute(sa.select(invitations)).mappings().all():
        created = row["expires_at"] - timedelta(days=7)
        connection.execute(
            invitations.update()
            .where(invitations.c.id == row["id"])
            .values(
                created_at=created,
                expires_at=created + timedelta(hours=48),
                inviter_group=groups.get(row["inviter_id"], ""),
                member_group=groups.get(row["member_id"]),
            )
        )
    with op.batch_alter_table(INVITATION) as batch:
        batch.alter_column("created_at", existing_type=sa.DateTime(), nullable=False)
        batch.alter_column("inviter_group", existing_type=sa.String(10), nullable=False)
        batch.create_index(INVITER_INDEX, ["inviter_phone", "created_at"])


def downgrade() -> None:
    invitations = sa.table(
        INVITATION,
        sa.column("id", sa.String()),
        sa.column("created_at", sa.DateTime()),
        sa.column("expires_at", sa.DateTime()),
    )
    connection = op.get_bind()
    for ident, created in connection.execute(sa.select(invitations.c.id, invitations.c.created_at)).all():
        connection.execute(
            invitations.update().where(invitations.c.id == ident).values(expires_at=created + timedelta(days=7))
        )
    with op.batch_alter_table(INVITATION) as batch:
        batch.drop_index(INVITER_INDEX)
        batch.drop_column("member_group")
        batch.drop_column("inviter_group")
        batch.drop_column("created_at")
    with op.batch_alter_table("care_grant") as batch:
        batch.drop_column("invitation_id")
    op.drop_table("care_pilot")
