"""AI 相册：相册（一个住户组一本）、照片、人物、场景标签（A2-31，D-101、D-109）

Revision ID: 0012
Revises: 0011
Create Date: 2026-11-05 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | Sequence[str] | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "album",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("household", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_album_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_album")),
        sa.UniqueConstraint("house_id", "household", name=op.f("uq_album_house_id")),
    )
    op.create_table(
        "album_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("album_id", sa.Integer(), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("thumb_key", sa.String(length=200), nullable=False),
        sa.Column("thumb_size", sa.Integer(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("taken_at", sa.DateTime(), nullable=True),
        sa.Column("sort_at", sa.DateTime(), nullable=False),
        sa.Column("uploader_id", sa.Integer(), nullable=False),
        sa.Column("uploader_name", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["album_id"], ["album.id"], name=op.f("fk_album_photo_album_id_album")),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"], name=op.f("fk_album_photo_file_id_stored_file")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_album_photo")),
        sa.UniqueConstraint("file_id", name=op.f("uq_album_photo_file_id")),
    )
    with op.batch_alter_table("album_photo", schema=None) as batch_op:
        batch_op.create_index("ix_album_photo_timeline", ["album_id", "sort_at", "id"], unique=False)
        batch_op.create_index(batch_op.f("ix_album_photo_uploader_id"), ["uploader_id"], unique=False)

    op.create_table(
        "album_person",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("album_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("cover_photo_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["album_id"], ["album.id"], name=op.f("fk_album_person_album_id_album")),
        sa.ForeignKeyConstraint(
            ["cover_photo_id"], ["album_photo.id"], name=op.f("fk_album_person_cover_photo_id_album_photo")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_album_person")),
    )
    with op.batch_alter_table("album_person", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_album_person_album_id"), ["album_id"], unique=False)

    op.create_table(
        "album_photo_tag",
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("tag", sa.String(length=20), nullable=False),
        sa.ForeignKeyConstraint(["photo_id"], ["album_photo.id"], name=op.f("fk_album_photo_tag_photo_id_album_photo")),
        sa.PrimaryKeyConstraint("photo_id", "tag", name=op.f("pk_album_photo_tag")),
    )
    with op.batch_alter_table("album_photo_tag", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_album_photo_tag_tag"), ["tag"], unique=False)

    op.create_table(
        "album_photo_person",
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("person_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["person_id"], ["album_person.id"], name=op.f("fk_album_photo_person_person_id_album_person")
        ),
        sa.ForeignKeyConstraint(
            ["photo_id"], ["album_photo.id"], name=op.f("fk_album_photo_person_photo_id_album_photo")
        ),
        sa.PrimaryKeyConstraint("photo_id", "person_id", name=op.f("pk_album_photo_person")),
    )
    with op.batch_alter_table("album_photo_person", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_album_photo_person_person_id"), ["person_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("album_photo_person", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_photo_person_person_id"))

    op.drop_table("album_photo_person")
    with op.batch_alter_table("album_photo_tag", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_photo_tag_tag"))

    op.drop_table("album_photo_tag")
    with op.batch_alter_table("album_person", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_person_album_id"))

    op.drop_table("album_person")
    with op.batch_alter_table("album_photo", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_photo_uploader_id"))
        batch_op.drop_index("ix_album_photo_timeline")

    op.drop_table("album_photo")
    op.drop_table("album")
