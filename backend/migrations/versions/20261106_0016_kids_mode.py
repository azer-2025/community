"""成长伙伴：儿童模式会话、拍的题（B2-52、B2-53，D-207）

Revision ID: 0016
Revises: 0015
Create Date: 2026-11-06 11:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | Sequence[str] | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "kids_session",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("child_id", sa.Integer(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("started_by", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["child_id"], ["child_profile.id"], name=op.f("fk_kids_session_child_id_child_profile"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["started_by"], ["resident.id"], name=op.f("fk_kids_session_started_by_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_kids_session")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_kids_session_token_hash")),
    )
    op.create_index(op.f("ix_kids_session_child_id"), "kids_session", ["child_id"], unique=False)
    op.create_table(
        "study_question",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("child_id", sa.Integer(), nullable=False),
        sa.Column("photo_file_id", sa.Integer(), nullable=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("figure", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["child_id"],
            ["child_profile.id"],
            name=op.f("fk_study_question_child_id_child_profile"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["photo_file_id"], ["stored_file.id"], name=op.f("fk_study_question_photo_file_id_stored_file")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_study_question")),
    )
    op.create_index(op.f("ix_study_question_child_id"), "study_question", ["child_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_study_question_child_id"), table_name="study_question")
    op.drop_table("study_question")
    op.drop_index(op.f("ix_kids_session_child_id"), table_name="kids_session")
    op.drop_table("kids_session")
