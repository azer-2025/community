"""Add encrypted vault document metadata and quota scope.

Revision ID: 0081
Revises: 0080
"""

import sqlalchemy as sa
from alembic import op

revision = "0081"
down_revision = "0080"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vault_document",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("household", sa.String(length=10), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("metadata_ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("metadata_nonce", sa.LargeBinary(length=12), nullable=False),
        sa.Column("content_nonce", sa.LargeBinary(length=12), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["house_id"], ["house.id"], name=op.f("fk_vault_document_house_id_house"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_vault_document")),
    )
    op.create_index("ix_vault_document_scope", "vault_document", ["house_id", "household", "status"])
    op.create_index("ix_vault_document_cleanup", "vault_document", ["status", "created_at"])


def downgrade() -> None:
    op.drop_table("vault_document")
