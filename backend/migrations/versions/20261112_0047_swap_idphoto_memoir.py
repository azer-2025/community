"""邻里闲置、证件照、家族回忆录（D-132）：swap_item / swap_photo / swap_want、idphoto_work、
memoir_book / memoir_chapter / memoir_photo / memoir_print。

Revision ID: 0047
Revises: 0046
Create Date: 2026-11-12 10:03:43.574826

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0047"
down_revision: str | Sequence[str] | None = "0046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "idphoto_work",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("spec", sa.String(length=20), nullable=False),
        sa.Column("background", sa.String(length=10), nullable=False),
        sa.Column("outfit", sa.String(length=10), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("error", sa.Text(), nullable=False),
        sa.Column("source_id", sa.Integer(), nullable=False),
        sa.Column("result_id", sa.Integer(), nullable=True),
        sa.Column("sheet_id", sa.Integer(), nullable=True),
        sa.Column("sheet_count", sa.Integer(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_idphoto_work_resident_id_resident")),
        sa.ForeignKeyConstraint(["result_id"], ["stored_file.id"], name=op.f("fk_idphoto_work_result_id_stored_file")),
        sa.ForeignKeyConstraint(["sheet_id"], ["stored_file.id"], name=op.f("fk_idphoto_work_sheet_id_stored_file")),
        sa.ForeignKeyConstraint(["source_id"], ["stored_file.id"], name=op.f("fk_idphoto_work_source_id_stored_file")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_idphoto_work")),
    )
    with op.batch_alter_table("idphoto_work", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_idphoto_work_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "memoir_book",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("household_group", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("narrator", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_memoir_book_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_memoir_book_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_memoir_book")),
    )
    with op.batch_alter_table("memoir_book", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_memoir_book_house_id"), ["house_id"], unique=False)

    op.create_table(
        "swap_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("condition", sa.String(length=20), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("pickup", sa.String(length=60), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("ai", sa.JSON(), nullable=True),
        sa.Column("want_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("sold_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_swap_item_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_swap_item")),
    )
    with op.batch_alter_table("swap_item", schema=None) as batch_op:
        batch_op.create_index("ix_swap_item_list", ["status", "created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_swap_item_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "memoir_chapter",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("book_id", sa.Integer(), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("raw", sa.Text(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("ai_written", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["book_id"], ["memoir_book.id"], name=op.f("fk_memoir_chapter_book_id_memoir_book")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_memoir_chapter")),
    )
    with op.batch_alter_table("memoir_chapter", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_memoir_chapter_book_id"), ["book_id"], unique=False)

    op.create_table(
        "memoir_print",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("book_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("size", sa.String(length=10), nullable=False),
        sa.Column("copies", sa.Integer(), nullable=False),
        sa.Column("contact", sa.String(length=40), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["book_id"], ["memoir_book.id"], name=op.f("fk_memoir_print_book_id_memoir_book")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_memoir_print_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_memoir_print")),
    )
    with op.batch_alter_table("memoir_print", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_memoir_print_book_id"), ["book_id"], unique=False)

    op.create_table(
        "swap_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=True),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("thumb_id", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"], name=op.f("fk_swap_photo_file_id_stored_file")),
        sa.ForeignKeyConstraint(["item_id"], ["swap_item.id"], name=op.f("fk_swap_photo_item_id_swap_item")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_swap_photo_resident_id_resident")),
        sa.ForeignKeyConstraint(["thumb_id"], ["stored_file.id"], name=op.f("fk_swap_photo_thumb_id_stored_file")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_swap_photo")),
    )
    with op.batch_alter_table("swap_photo", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_swap_photo_item_id"), ["item_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_swap_photo_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "swap_want",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["item_id"], ["swap_item.id"], name=op.f("fk_swap_want_item_id_swap_item")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_swap_want_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_swap_want")),
        sa.UniqueConstraint("item_id", "resident_id", name=op.f("uq_swap_want_item_id")),
    )
    with op.batch_alter_table("swap_want", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_swap_want_item_id"), ["item_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_swap_want_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "memoir_photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("chapter_id", sa.Integer(), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.Column("thumb_id", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("caption", sa.String(length=80), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("sort", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["chapter_id"], ["memoir_chapter.id"], name=op.f("fk_memoir_photo_chapter_id_memoir_chapter")
        ),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_memoir_photo_created_by_resident")),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"], name=op.f("fk_memoir_photo_file_id_stored_file")),
        sa.ForeignKeyConstraint(["thumb_id"], ["stored_file.id"], name=op.f("fk_memoir_photo_thumb_id_stored_file")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_memoir_photo")),
    )
    with op.batch_alter_table("memoir_photo", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_memoir_photo_chapter_id"), ["chapter_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("memoir_photo", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_memoir_photo_chapter_id"))

    op.drop_table("memoir_photo")
    with op.batch_alter_table("swap_want", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_swap_want_resident_id"))
        batch_op.drop_index(batch_op.f("ix_swap_want_item_id"))

    op.drop_table("swap_want")
    with op.batch_alter_table("swap_photo", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_swap_photo_resident_id"))
        batch_op.drop_index(batch_op.f("ix_swap_photo_item_id"))

    op.drop_table("swap_photo")
    with op.batch_alter_table("memoir_print", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_memoir_print_book_id"))

    op.drop_table("memoir_print")
    with op.batch_alter_table("memoir_chapter", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_memoir_chapter_book_id"))

    op.drop_table("memoir_chapter")
    with op.batch_alter_table("swap_item", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_swap_item_resident_id"))
        batch_op.drop_index("ix_swap_item_list")

    op.drop_table("swap_item")
    with op.batch_alter_table("memoir_book", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_memoir_book_house_id"))

    op.drop_table("memoir_book")
    with op.batch_alter_table("idphoto_work", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_idphoto_work_resident_id"))

    op.drop_table("idphoto_work")
