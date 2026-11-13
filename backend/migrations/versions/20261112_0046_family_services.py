"""家庭类服务（D-131）：家庭账本 ledger_entry、ledger_receipt、ledger_advice，营养菜谱 recipe_member、recipe_fridge、
recipe_plan，宠物管家 pet、pet_care、pet_question。

Revision ID: 0046
Revises: 0045
Create Date: 2026-11-12 22:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0046"
down_revision: str | Sequence[str] | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ledger_advice",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("month", sa.String(length=7), nullable=False),
        sa.Column("tips", sa.JSON(), nullable=False),
        sa.Column("entries", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_ledger_advice_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_ledger_advice_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledger_advice")),
        sa.UniqueConstraint("house_id", "house_group", "month", name="uq_ledger_advice_month"),
    )
    op.create_table(
        "ledger_entry",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("merchant", sa.String(length=40), nullable=False),
        sa.Column("note", sa.String(length=60), nullable=False),
        sa.Column("spent_on", sa.Date(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("trade_no", sa.String(length=64), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_ledger_entry_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_ledger_entry_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledger_entry")),
    )
    with op.batch_alter_table("ledger_entry", schema=None) as batch_op:
        batch_op.create_index("ix_ledger_entry_home", ["house_id", "house_group", "spent_on"], unique=False)

    op.create_table(
        "pet",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("name", sa.String(length=10), nullable=False),
        sa.Column("species", sa.String(length=10), nullable=False),
        sa.Column("breed", sa.String(length=20), nullable=False),
        sa.Column("gender", sa.String(length=10), nullable=False),
        sa.Column("birthday", sa.Date(), nullable=True),
        sa.Column("weight_kg", sa.Float(), nullable=True),
        sa.Column("photo_id", sa.Integer(), nullable=True),
        sa.Column("thumb_id", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(length=100), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("removed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_pet_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_pet_house_id_house")),
        sa.ForeignKeyConstraint(["photo_id"], ["stored_file.id"], name=op.f("fk_pet_photo_id_stored_file")),
        sa.ForeignKeyConstraint(["thumb_id"], ["stored_file.id"], name=op.f("fk_pet_thumb_id_stored_file")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pet")),
    )
    with op.batch_alter_table("pet", schema=None) as batch_op:
        batch_op.create_index("ix_pet_home", ["house_id", "house_group"], unique=False)

    op.create_table(
        "recipe_fridge",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("name", sa.String(length=20), nullable=False),
        sa.Column("amount", sa.String(length=20), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_recipe_fridge_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_recipe_fridge_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recipe_fridge")),
    )
    with op.batch_alter_table("recipe_fridge", schema=None) as batch_op:
        batch_op.create_index("ix_recipe_fridge_home", ["house_id", "house_group"], unique=False)

    op.create_table(
        "recipe_member",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("name", sa.String(length=10), nullable=False),
        sa.Column("conditions", sa.JSON(), nullable=False),
        sa.Column("allergies", sa.String(length=40), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_recipe_member_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_recipe_member_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recipe_member")),
    )
    with op.batch_alter_table("recipe_member", schema=None) as batch_op:
        batch_op.create_index("ix_recipe_member_home", ["house_id", "house_group"], unique=False)

    op.create_table(
        "recipe_plan",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("start_on", sa.Date(), nullable=False),
        sa.Column("days", sa.JSON(), nullable=False),
        sa.Column("shopping", sa.JSON(), nullable=False),
        sa.Column("note", sa.String(length=300), nullable=False),
        sa.Column("dishes", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_recipe_plan_created_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_recipe_plan_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recipe_plan")),
    )
    with op.batch_alter_table("recipe_plan", schema=None) as batch_op:
        batch_op.create_index("ix_recipe_plan_home", ["house_id", "house_group"], unique=False)

    op.create_table(
        "ledger_receipt",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("scanned_by", sa.Integer(), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("cost_yuan", sa.Float(), nullable=False),
        sa.Column("entry_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["entry_id"], ["ledger_entry.id"], name=op.f("fk_ledger_receipt_entry_id_ledger_entry")
        ),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_ledger_receipt_house_id_house")),
        sa.ForeignKeyConstraint(["scanned_by"], ["resident.id"], name=op.f("fk_ledger_receipt_scanned_by_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledger_receipt")),
    )
    with op.batch_alter_table("ledger_receipt", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_ledger_receipt_house_id"), ["house_id"], unique=False)

    op.create_table(
        "pet_care",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("pet_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=20), nullable=False),
        sa.Column("done_on", sa.Date(), nullable=False),
        sa.Column("next_on", sa.Date(), nullable=True),
        sa.Column("note", sa.String(length=60), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["resident.id"], name=op.f("fk_pet_care_created_by_resident")),
        sa.ForeignKeyConstraint(["pet_id"], ["pet.id"], name=op.f("fk_pet_care_pet_id_pet")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pet_care")),
    )
    with op.batch_alter_table("pet_care", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pet_care_pet_id"), ["pet_id"], unique=False)

    op.create_table(
        "pet_question",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("house_group", sa.String(length=10), nullable=False),
        sa.Column("pet_id", sa.Integer(), nullable=True),
        sa.Column("asked_by", sa.Integer(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("urgent", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["asked_by"], ["resident.id"], name=op.f("fk_pet_question_asked_by_resident")),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_pet_question_house_id_house")),
        sa.ForeignKeyConstraint(["pet_id"], ["pet.id"], name=op.f("fk_pet_question_pet_id_pet")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pet_question")),
    )
    with op.batch_alter_table("pet_question", schema=None) as batch_op:
        batch_op.create_index("ix_pet_question_home", ["house_id", "house_group"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("pet_question", schema=None) as batch_op:
        batch_op.drop_index("ix_pet_question_home")

    op.drop_table("pet_question")
    with op.batch_alter_table("pet_care", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pet_care_pet_id"))

    op.drop_table("pet_care")
    with op.batch_alter_table("ledger_receipt", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_ledger_receipt_house_id"))

    op.drop_table("ledger_receipt")
    with op.batch_alter_table("recipe_plan", schema=None) as batch_op:
        batch_op.drop_index("ix_recipe_plan_home")

    op.drop_table("recipe_plan")
    with op.batch_alter_table("recipe_member", schema=None) as batch_op:
        batch_op.drop_index("ix_recipe_member_home")

    op.drop_table("recipe_member")
    with op.batch_alter_table("recipe_fridge", schema=None) as batch_op:
        batch_op.drop_index("ix_recipe_fridge_home")

    op.drop_table("recipe_fridge")
    with op.batch_alter_table("pet", schema=None) as batch_op:
        batch_op.drop_index("ix_pet_home")

    op.drop_table("pet")
    with op.batch_alter_table("ledger_entry", schema=None) as batch_op:
        batch_op.drop_index("ix_ledger_entry_home")

    op.drop_table("ledger_entry")
    op.drop_table("ledger_advice")
