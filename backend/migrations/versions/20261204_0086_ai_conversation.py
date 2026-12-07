"""Store resident AI conversations and messages."""

import sqlalchemy as sa
from alembic import op

revision = "0086_ai_conversation"
down_revision = "0085_custom_recipes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_conversation",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("resident_id", sa.Integer(), sa.ForeignKey("resident.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_ai_conversation_resident_updated",
        "ai_conversation",
        ["resident_id", "updated_at", "id"],
    )
    op.create_table(
        "ai_conversation_message",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "conversation_id",
            sa.Integer(),
            sa.ForeignKey("ai_conversation.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_ai_conversation_message_conversation",
        "ai_conversation_message",
        ["conversation_id", "id"],
    )


def downgrade() -> None:
    op.drop_index("ix_ai_conversation_message_conversation", table_name="ai_conversation_message")
    op.drop_table("ai_conversation_message")
    op.drop_index("ix_ai_conversation_resident_updated", table_name="ai_conversation")
    op.drop_table("ai_conversation")
