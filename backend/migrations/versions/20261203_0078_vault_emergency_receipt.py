"""Persist named emergency access receipts without card contents.

Revision ID: 0078
Revises: 0077
"""

import sqlalchemy as sa
from alembic import op

revision = "0078"
down_revision = "0077"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("vault_emergency_token") as batch:
        batch.add_column(sa.Column("family_binding", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("token_nonce", sa.String(length=64), nullable=True))
    op.create_table(
        "vault_emergency_receipt",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("token_id", sa.Integer(), nullable=True),
        sa.Column("alert_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("staff_id", sa.Integer(), nullable=False),
        sa.Column("viewer_name", sa.String(length=40), nullable=False),
        sa.Column("channel", sa.String(length=20), nullable=False),
        sa.Column("viewed_at", sa.DateTime(), nullable=False),
        sa.Column("approved_fields", sa.JSON(), nullable=False),
        sa.Column("destroyed_at", sa.DateTime(), nullable=True),
        sa.Column("destroy_reason", sa.String(length=120), nullable=False),
        sa.ForeignKeyConstraint(
            ["token_id"],
            ["vault_emergency_token.id"],
            ondelete="SET NULL",
            name=op.f("fk_vault_emergency_receipt_token_id_vault_emergency_token"),
        ),
        sa.ForeignKeyConstraint(
            ["alert_id"],
            ["alert.id"],
            ondelete="CASCADE",
            name=op.f("fk_vault_emergency_receipt_alert_id_alert"),
        ),
        sa.ForeignKeyConstraint(
            ["resident_id"],
            ["resident.id"],
            ondelete="CASCADE",
            name=op.f("fk_vault_emergency_receipt_resident_id_resident"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_vault_emergency_receipt")),
        sa.UniqueConstraint("token_id", "staff_id", name="uq_vault_emergency_receipt_viewer"),
    )
    op.create_index("ix_vault_emergency_receipt_resident", "vault_emergency_receipt", ["resident_id", "id"])


def downgrade() -> None:
    op.drop_table("vault_emergency_receipt")
    with op.batch_alter_table("vault_emergency_token") as batch:
        batch.drop_column("token_nonce")
        batch.drop_column("family_binding")
