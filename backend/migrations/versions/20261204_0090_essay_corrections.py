"""Store saved corrections and review progress for children's essays."""

import sqlalchemy as sa
from alembic import op

revision = "0090_essay_corrections"
down_revision = "0089_app_purchase_ledger"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "essay_correction",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("review_id", sa.Integer(), sa.ForeignKey("essay_review.id", ondelete="CASCADE"), nullable=False),
        sa.Column("typo_index", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("wrong", sa.String(100), nullable=False),
        sa.Column("right", sa.String(100), nullable=False),
        sa.Column("why", sa.String(100), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("review_id", "typo_index", name="uq_essay_correction_review_typo"),
    )


def downgrade() -> None:
    op.drop_table("essay_correction")
