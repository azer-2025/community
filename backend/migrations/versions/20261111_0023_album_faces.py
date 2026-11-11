"""相册人物识别与场景标签（A3-31～A3-35，D-116）：album_face 存人脸位置和特征；album 记户主同意；
album_person 加「这是我」；album_photo 记识别、打标签做没做过。album_photo_person 改由 album_face 代替（W2 建的空表）。

Revision ID: 0023
Revises: 0022
Create Date: 2026-11-11 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | Sequence[str] | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "album_face",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("album_id", sa.Integer(), nullable=False),
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("person_id", sa.Integer(), nullable=True),
        sa.Column("not_person_id", sa.Integer(), nullable=True),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("w", sa.Float(), nullable=False),
        sa.Column("h", sa.Float(), nullable=False),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("embedding", sa.LargeBinary(), nullable=False),
        sa.ForeignKeyConstraint(["album_id"], ["album.id"], name=op.f("fk_album_face_album_id_album")),
        sa.ForeignKeyConstraint(["person_id"], ["album_person.id"], name=op.f("fk_album_face_person_id_album_person")),
        sa.ForeignKeyConstraint(["photo_id"], ["album_photo.id"], name=op.f("fk_album_face_photo_id_album_photo")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_album_face")),
    )
    with op.batch_alter_table("album_face", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_album_face_album_id"), ["album_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_album_face_person_id"), ["person_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_album_face_photo_id"), ["photo_id"], unique=False)

    with op.batch_alter_table("album_photo_person", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_photo_person_person_id"))

    op.drop_table("album_photo_person")
    with op.batch_alter_table("album", schema=None) as batch_op:
        batch_op.add_column(sa.Column("face_on_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("face_by", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("face_version", sa.Integer(), nullable=True))

    with op.batch_alter_table("album_person", schema=None) as batch_op:
        batch_op.add_column(sa.Column("resident_id", sa.Integer(), nullable=True))

    with op.batch_alter_table("album_photo", schema=None) as batch_op:
        batch_op.add_column(sa.Column("faces_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("tags_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("tags_error", sa.String(length=300), server_default="", nullable=False))


def downgrade() -> None:
    with op.batch_alter_table("album_photo", schema=None) as batch_op:
        batch_op.drop_column("tags_error")
        batch_op.drop_column("tags_at")
        batch_op.drop_column("faces_at")

    with op.batch_alter_table("album_person", schema=None) as batch_op:
        batch_op.drop_column("resident_id")

    with op.batch_alter_table("album", schema=None) as batch_op:
        batch_op.drop_column("face_version")
        batch_op.drop_column("face_by")
        batch_op.drop_column("face_on_at")

    op.create_table(
        "album_photo_person",
        sa.Column("photo_id", sa.INTEGER(), nullable=False),
        sa.Column("person_id", sa.INTEGER(), nullable=False),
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

    with op.batch_alter_table("album_face", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_face_photo_id"))
        batch_op.drop_index(batch_op.f("ix_album_face_person_id"))
        batch_op.drop_index(batch_op.f("ix_album_face_album_id"))

    op.drop_table("album_face")
