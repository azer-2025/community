"""Store resident-authored recipes.

Revision ID: 0085_custom_recipes
Revises: 0084_bill_ledger
"""

import sqlalchemy as sa
from alembic import op

revision = "0085_custom_recipes"
down_revision = "0084_bill_ledger"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "recipe_custom",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("house_id", sa.Integer(), sa.ForeignKey("house.id"), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("resident.id"), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("servings", sa.Integer(), nullable=False),
        sa.Column("ingredients", sa.JSON(), nullable=False),
        sa.Column("steps", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_recipe_custom_owner_updated", "recipe_custom", ["created_by", "house_id", "house_group", "updated_at", "id"]
    )


def downgrade() -> None:
    op.drop_index("ix_recipe_custom_owner_updated", table_name="recipe_custom")
    op.drop_table("recipe_custom")
