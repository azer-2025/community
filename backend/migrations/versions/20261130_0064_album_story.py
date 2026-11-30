"""Voice stories attached to shared family photos.

Revision ID: 0064
Revises: 0063
"""

import sqlalchemy as sa
from alembic import op

revision = "0064"
down_revision = "0063"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "album_story",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("collection_id", sa.Integer(), nullable=False),
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("narrator", sa.String(40), nullable=False),
        sa.Column("audio_key", sa.String(200), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("confirmed", sa.Boolean(), nullable=False),
        sa.Column("allow_publish", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("collection_id", "photo_id", "resident_id"),
    )
    op.create_index("ix_album_story_collection_id", "album_story", ["collection_id"])
    op.create_index("ix_album_story_photo_id", "album_story", ["photo_id"])


def downgrade() -> None:
    op.drop_table("album_story")
