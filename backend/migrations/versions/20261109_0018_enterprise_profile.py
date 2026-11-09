"""政策申报：企业画像 enterprise_profile（B2-64）

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-09 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | Sequence[str] | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "enterprise_profile",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("enterprise_id", sa.Integer(), nullable=False),
        sa.Column("register_area", sa.String(length=10), nullable=False),
        sa.Column("founded_on", sa.Date(), nullable=True),
        sa.Column("revenue_wan", sa.Integer(), nullable=True),
        sa.Column("rd_expense_wan", sa.Integer(), nullable=True),
        sa.Column("invention_patents", sa.Integer(), nullable=False),
        sa.Column("utility_models", sa.Integer(), nullable=False),
        sa.Column("software_copyrights", sa.Integer(), nullable=False),
        sa.Column("qualifications", sa.JSON(), nullable=False),
        sa.Column("credit", sa.String(length=10), nullable=False),
        sa.Column("updated_by", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["enterprise_id"], ["enterprise.id"], name=op.f("fk_enterprise_profile_enterprise_id_enterprise")
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["enterprise_member.id"], name=op.f("fk_enterprise_profile_updated_by_enterprise_member")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enterprise_profile")),
        sa.UniqueConstraint("enterprise_id", name=op.f("uq_enterprise_profile_enterprise_id")),
    )


def downgrade() -> None:
    op.drop_table("enterprise_profile")
