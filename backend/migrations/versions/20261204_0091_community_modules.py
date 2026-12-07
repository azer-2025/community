"""社区三模块：活动、闲置短借、达人（D-249）

Revision ID: 0091_community_modules
Revises: 0090_essay_corrections
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0091_community_modules"
down_revision: str | Sequence[str] | None = "0090_essay_corrections"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "community_event",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("organizer_type", sa.String(length=16), nullable=False),
        sa.Column("organizer_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("place", sa.String(length=60), nullable=False),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("ends_at", sa.DateTime(), nullable=False),
        sa.Column("signup_deadline", sa.DateTime(), nullable=True),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("joined", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_event_status", "community_event", ["status"])

    op.create_table(
        "community_event_signup",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("companions", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["event_id"], ["community_event.id"]),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_id", "resident_id", name="uq_event_signup"),
    )
    op.create_index("ix_community_event_signup_event_id", "community_event_signup", ["event_id"])
    op.create_index("ix_community_event_signup_resident_id", "community_event_signup", ["resident_id"])

    op.create_table(
        "community_item",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=40), nullable=False),
        sa.Column("category", sa.String(length=10), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("photos", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_item_owner_id", "community_item", ["owner_id"])
    op.create_index("ix_community_item_status", "community_item", ["status"])

    op.create_table(
        "community_rent_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("borrower_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["borrower_id"], ["resident.id"]),
        sa.ForeignKeyConstraint(["item_id"], ["community_item.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_community_rent_order_item_id", "community_rent_order", ["item_id"])
    op.create_index("ix_community_rent_order_borrower_id", "community_rent_order", ["borrower_id"])

    op.create_table(
        "community_talent",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("skills", sa.JSON(), nullable=False),
        sa.Column("intro", sa.Text(), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("price_unit", sa.String(length=8), nullable=False),
        sa.Column("service_area", sa.String(length=40), nullable=False),
        sa.Column("accepts_home", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("service_count", sa.Integer(), nullable=False),
        sa.Column("rating_sum", sa.Integer(), nullable=False),
        sa.Column("rating_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("resident_id"),
    )
    op.create_index("ix_community_talent_status", "community_talent", ["status"])

    op.create_table(
        "community_talent_slot",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("talent_id", sa.Integer(), nullable=False),
        sa.Column("start_at", sa.DateTime(), nullable=False),
        sa.Column("end_at", sa.DateTime(), nullable=False),
        sa.Column("state", sa.String(length=8), nullable=False),
        sa.Column("held_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["talent_id"], ["community_talent.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("talent_id", "start_at", name="uq_talent_slot_start"),
    )
    op.create_index("ix_community_talent_slot_talent_id", "community_talent_slot", ["talent_id"])
    op.create_index("ix_community_talent_slot_state", "community_talent_slot", ["state"])

    op.create_table(
        "community_talent_order",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("talent_id", sa.Integer(), nullable=False),
        sa.Column("slot_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"]),
        sa.ForeignKeyConstraint(["slot_id"], ["community_talent_slot.id"]),
        sa.ForeignKeyConstraint(["talent_id"], ["community_talent.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slot_id"),
    )
    op.create_index("ix_community_talent_order_talent_id", "community_talent_order", ["talent_id"])
    op.create_index("ix_community_talent_order_resident_id", "community_talent_order", ["resident_id"])


def downgrade() -> None:
    op.drop_index("ix_community_talent_order_resident_id", table_name="community_talent_order")
    op.drop_index("ix_community_talent_order_talent_id", table_name="community_talent_order")
    op.drop_table("community_talent_order")
    op.drop_index("ix_community_talent_slot_state", table_name="community_talent_slot")
    op.drop_index("ix_community_talent_slot_talent_id", table_name="community_talent_slot")
    op.drop_table("community_talent_slot")
    op.drop_index("ix_community_talent_status", table_name="community_talent")
    op.drop_table("community_talent")
    op.drop_index("ix_community_rent_order_borrower_id", table_name="community_rent_order")
    op.drop_index("ix_community_rent_order_item_id", table_name="community_rent_order")
    op.drop_table("community_rent_order")
    op.drop_index("ix_community_item_status", table_name="community_item")
    op.drop_index("ix_community_item_owner_id", table_name="community_item")
    op.drop_table("community_item")
    op.drop_index("ix_community_event_signup_resident_id", table_name="community_event_signup")
    op.drop_index("ix_community_event_signup_event_id", table_name="community_event_signup")
    op.drop_table("community_event_signup")
    op.drop_index("ix_community_event_status", table_name="community_event")
    op.drop_table("community_event")
