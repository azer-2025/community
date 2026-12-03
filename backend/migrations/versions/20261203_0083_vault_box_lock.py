"""Wrap vault box keys with a passcode and persist unlock sessions.

Revision ID: 0083
Revises: 0082
"""

import sqlalchemy as sa
from alembic import op

revision = "0083"
down_revision = "0082"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vault_box_lock",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("household", sa.String(length=10), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("wrapped_key", sa.LargeBinary(length=48), nullable=False),
        sa.Column("wrap_nonce", sa.LargeBinary(length=12), nullable=False),
        sa.Column("passcode_salt", sa.LargeBinary(length=32), nullable=True),
        sa.Column("failed_attempts", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["house_id"], ["house.id"], name=op.f("fk_vault_box_lock_house_id_house"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_vault_box_lock")),
        sa.UniqueConstraint("house_id", "household", name="uq_vault_box_lock_scope"),
    )
    op.create_table(
        "vault_box_unlock",
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("box_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("key_nonce", sa.LargeBinary(length=12), nullable=False),
        sa.Column("wrapped_key", sa.LargeBinary(length=48), nullable=False),
        sa.ForeignKeyConstraint(
            ["box_id"],
            ["vault_box_lock.id"],
            name=op.f("fk_vault_box_unlock_box_id_vault_box_lock"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["resident_id"], ["resident.id"], name=op.f("fk_vault_box_unlock_resident_id_resident"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("token_hash", name=op.f("pk_vault_box_unlock")),
    )
    op.create_index("ix_vault_box_unlock_box_id", "vault_box_unlock", ["box_id"])
    op.create_index("ix_vault_box_unlock_expires_at", "vault_box_unlock", ["expires_at"])


def downgrade() -> None:
    op.drop_table("vault_box_unlock")
    op.drop_table("vault_box_lock")
