"""企业知识库：文档、可见部门（A2-42）

Revision ID: 0017
Revises: 0016
Create Date: 2026-11-06 03:15:38.211524

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | Sequence[str] | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "enterprise_kb_document",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("uploader_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=100), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("roles", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("error", sa.String(length=200), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("chars", sa.Integer(), nullable=True),
        sa.Column("pages", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("parsed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_enterprise_kb_document_enterprise_id_enterprise")
        ),
        sa.ForeignKeyConstraint(
            ["file_id"], ["stored_file.id"], name=op.f("fk_enterprise_kb_document_file_id_stored_file")
        ),
        sa.ForeignKeyConstraint(
            ["uploader_id"],
            ["enterprise_member.id"],
            name=op.f("fk_enterprise_kb_document_uploader_id_enterprise_member"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enterprise_kb_document")),
        sa.UniqueConstraint("file_id", name=op.f("uq_enterprise_kb_document_file_id")),
    )
    with op.batch_alter_table("enterprise_kb_document", schema=None) as batch_op:
        batch_op.create_index("ix_enterprise_kb_document_list", ["enterprise_id", "created_at"], unique=False)

    op.create_table(
        "enterprise_kb_scope",
        sa.Column("document_id", sa.Integer(), nullable=False),
        sa.Column("department_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["department_id"],
            ["enterprise_department.id"],
            name=op.f("fk_enterprise_kb_scope_department_id_enterprise_department"),
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["enterprise_kb_document.id"],
            name=op.f("fk_enterprise_kb_scope_document_id_enterprise_kb_document"),
        ),
        sa.PrimaryKeyConstraint("document_id", "department_id", name=op.f("pk_enterprise_kb_scope")),
    )
    with op.batch_alter_table("enterprise_kb_scope", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_enterprise_kb_scope_department_id"), ["department_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("enterprise_kb_scope", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_enterprise_kb_scope_department_id"))

    op.drop_table("enterprise_kb_scope")
    with op.batch_alter_table("enterprise_kb_document", schema=None) as batch_op:
        batch_op.drop_index("ix_enterprise_kb_document_list")

    op.drop_table("enterprise_kb_document")
