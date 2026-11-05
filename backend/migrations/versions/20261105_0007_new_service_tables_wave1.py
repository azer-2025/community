"""一期新服务数据表：商户、惠民政策、AI 绘画、生活助手、儿童档案、AI 店长、营销内容、快递、网格走访（B2-32、B2-37、B2-42、B2-48、B2-51、B2-55、B2-57、B2-60、B2-62）

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-05 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | Sequence[str] | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "policy",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=5), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("audience", sa.String(length=4), nullable=False),
        sa.Column("topic", sa.String(length=10), nullable=False),
        sa.Column("summary", sa.String(length=40), nullable=False),
        sa.Column("eligibility", sa.Text(), nullable=False),
        sa.Column("exclusive", sa.Text(), nullable=False),
        sa.Column("benefit", sa.Text(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=True),
        sa.Column("payout", sa.String(length=4), nullable=False),
        sa.Column("time_limit", sa.String(length=40), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("effective_to", sa.Date(), nullable=True),
        sa.Column("apply_from", sa.Date(), nullable=True),
        sa.Column("apply_to", sa.Date(), nullable=True),
        sa.Column("region", sa.String(length=10), nullable=False),
        sa.Column("issuer", sa.String(length=60), nullable=False),
        sa.Column("doc_no", sa.String(length=60), nullable=False),
        sa.Column("source", sa.String(length=3), nullable=False),
        sa.Column("url", sa.String(length=500), nullable=False),
        sa.Column("validity", sa.Text(), nullable=False),
        sa.Column("compiled_by", sa.String(length=20), nullable=False),
        sa.Column("compiled_on", sa.Date(), nullable=False),
        sa.Column("review", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=4), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_policy")),
        sa.UniqueConstraint("code", name=op.f("uq_policy_code")),
    )
    with op.batch_alter_table("policy", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_policy_audience"), ["audience"], unique=False)
        batch_op.create_index(batch_op.f("ix_policy_status"), ["status"], unique=False)

    op.create_table(
        "life_provider",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=4), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("short_name", sa.String(length=8), nullable=False),
        sa.Column("credit_code", sa.String(length=18), nullable=False),
        sa.Column("license_file_id", sa.Integer(), nullable=True),
        sa.Column("license_expires", sa.Date(), nullable=True),
        sa.Column("owner_name", sa.String(length=40), nullable=False),
        sa.Column("owner_phone", sa.String(length=20), nullable=False),
        sa.Column("service_phone", sa.String(length=20), nullable=False),
        sa.Column("categories", sa.JSON(), nullable=False),
        sa.Column("area", sa.String(length=100), nullable=False),
        sa.Column("insurance", sa.String(length=100), nullable=False),
        sa.Column("contract_from", sa.Date(), nullable=True),
        sa.Column("contract_to", sa.Date(), nullable=True),
        sa.Column("settle_permille", sa.Integer(), nullable=True),
        sa.Column("bank_account", sa.JSON(), nullable=False),
        sa.Column("hours", sa.JSON(), nullable=False),
        sa.Column("slot_minutes", sa.Integer(), nullable=False),
        sa.Column("slot_capacity", sa.Integer(), nullable=False),
        sa.Column("lead_minutes", sa.Integer(), nullable=False),
        sa.Column("max_days", sa.Integer(), nullable=False),
        sa.Column("closed_dates", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=4), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["license_file_id"], ["stored_file.id"], name=op.f("fk_life_provider_license_file_id_stored_file")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_life_provider")),
        sa.UniqueConstraint("code", name=op.f("uq_life_provider_code")),
    )
    with op.batch_alter_table("life_provider", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_life_provider_status"), ["status"], unique=False)

    op.create_table(
        "merchant",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("credit_code", sa.String(length=18), nullable=False),
        sa.Column("license_file_id", sa.Integer(), nullable=True),
        sa.Column("contact_name", sa.String(length=40), nullable=False),
        sa.Column("contact_phone", sa.String(length=20), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("reject_reason", sa.String(length=200), nullable=False),
        sa.Column("reviewed_by", sa.Integer(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["license_file_id"], ["stored_file.id"], name=op.f("fk_merchant_license_file_id_stored_file")
        ),
        sa.ForeignKeyConstraint(["reviewed_by"], ["staff.id"], name=op.f("fk_merchant_reviewed_by_staff")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant")),
        sa.UniqueConstraint("credit_code", name=op.f("uq_merchant_credit_code")),
    )
    with op.batch_alter_table("merchant", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_merchant_status"), ["status"], unique=False)

    op.create_table(
        "policy_channel",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("policy_id", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=2), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("address", sa.String(length=300), nullable=False),
        sa.Column("phone", sa.String(length=40), nullable=False),
        sa.ForeignKeyConstraint(["policy_id"], ["policy.id"], name=op.f("fk_policy_channel_policy_id_policy")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_policy_channel")),
    )
    with op.batch_alter_table("policy_channel", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_policy_channel_policy_id"), ["policy_id"], unique=False)

    op.create_table(
        "policy_condition",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("policy_id", sa.Integer(), nullable=False),
        sa.Column("group_no", sa.String(length=10), nullable=False),
        sa.Column("field", sa.String(length=20), nullable=False),
        sa.Column("op", sa.String(length=10), nullable=False),
        sa.Column("value", sa.String(length=200), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.ForeignKeyConstraint(["policy_id"], ["policy.id"], name=op.f("fk_policy_condition_policy_id_policy")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_policy_condition")),
    )
    with op.batch_alter_table("policy_condition", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_policy_condition_policy_id"), ["policy_id"], unique=False)

    op.create_table(
        "policy_material",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("policy_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("copies", sa.String(length=40), nullable=False),
        sa.Column("note", sa.String(length=200), nullable=False),
        sa.Column("needed_when", sa.String(length=60), nullable=False),
        sa.ForeignKeyConstraint(["policy_id"], ["policy.id"], name=op.f("fk_policy_material_policy_id_policy")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_policy_material")),
    )
    with op.batch_alter_table("policy_material", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_policy_material_policy_id"), ["policy_id"], unique=False)

    op.create_table(
        "child_profile",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("nickname", sa.String(length=20), nullable=False),
        sa.Column("grade", sa.String(length=10), nullable=False),
        sa.Column("daily_minutes", sa.Integer(), nullable=False),
        sa.Column("consent_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_child_profile_house_id_house")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_child_profile")),
    )
    with op.batch_alter_table("child_profile", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_child_profile_house_id"), ["house_id"], unique=False)

    op.create_table(
        "life_price",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("provider_id", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(length=10), nullable=False),
        sa.Column("item", sa.String(length=40), nullable=False),
        sa.Column("pricing", sa.String(length=4), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=False),
        sa.Column("tier", sa.String(length=20), nullable=False),
        sa.Column("minimum", sa.String(length=40), nullable=False),
        sa.Column("extras", sa.JSON(), nullable=False),
        sa.Column("includes", sa.String(length=200), nullable=False),
        sa.Column("excludes", sa.String(length=200), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["provider_id"], ["life_provider.id"], name=op.f("fk_life_price_provider_id_life_provider")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_life_price")),
    )
    with op.batch_alter_table("life_price", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_life_price_provider_id"), ["provider_id"], unique=False)

    op.create_table(
        "life_worker",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("provider_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("certs", sa.JSON(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["provider_id"], ["life_provider.id"], name=op.f("fk_life_worker_provider_id_life_provider")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_life_worker")),
    )
    with op.batch_alter_table("life_worker", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_life_worker_provider_id"), ["provider_id"], unique=False)

    op.create_table(
        "merchant_store",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("address", sa.String(length=120), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("hours", sa.String(length=60), nullable=False),
        sa.Column("is_open", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_merchant_store_merchant_id_merchant")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant_store")),
    )
    with op.batch_alter_table("merchant_store", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_merchant_store_merchant_id"), ["merchant_id"], unique=False)

    op.create_table(
        "parcel",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("tracking_no", sa.String(length=40), nullable=False),
        sa.Column("carrier", sa.String(length=20), nullable=False),
        sa.Column("phone_tail", sa.String(length=4), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=True),
        sa.Column("pickup_code", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("in_at", sa.DateTime(), nullable=False),
        sa.Column("out_at", sa.DateTime(), nullable=True),
        sa.Column("operator_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_parcel_house_id_house")),
        sa.ForeignKeyConstraint(["operator_id"], ["staff.id"], name=op.f("fk_parcel_operator_id_staff")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_parcel")),
        sa.UniqueConstraint("tracking_no", name=op.f("uq_parcel_tracking_no")),
    )
    with op.batch_alter_table("parcel", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_parcel_house_id"), ["house_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_parcel_in_at"), ["in_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_parcel_phone_tail"), ["phone_tail"], unique=False)
        batch_op.create_index(batch_op.f("ix_parcel_status"), ["status"], unique=False)

    op.create_table(
        "child_guardian",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("child_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["child_id"],
            ["child_profile.id"],
            name=op.f("fk_child_guardian_child_id_child_profile"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_child_guardian_resident_id_resident")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_child_guardian")),
    )
    with op.batch_alter_table("child_guardian", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_child_guardian_child_id"), ["child_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_child_guardian_resident_id"), ["resident_id"], unique=False)

    op.create_table(
        "drawing_work",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("style", sa.String(length=20), nullable=False),
        sa.Column("source_file_id", sa.Integer(), nullable=True),
        sa.Column("result_file_ids", sa.JSON(), nullable=False),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.Column("cost", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("task_id", sa.String(length=80), nullable=False),
        sa.Column("error", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_drawing_work_house_id_house")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_drawing_work_resident_id_resident")),
        sa.ForeignKeyConstraint(
            ["source_file_id"], ["stored_file.id"], name=op.f("fk_drawing_work_source_file_id_stored_file")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_drawing_work")),
    )
    with op.batch_alter_table("drawing_work", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_drawing_work_created_at"), ["created_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_drawing_work_house_id"), ["house_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_drawing_work_status"), ["status"], unique=False)

    op.create_table(
        "merchant_user",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("role", sa.String(length=10), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("last_login_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["merchant_id"], ["merchant.id"], name=op.f("fk_merchant_user_merchant_id_merchant")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_merchant_user_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_merchant_user")),
        sa.UniqueConstraint("phone", name=op.f("uq_merchant_user_phone")),
    )
    with op.batch_alter_table("merchant_user", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_merchant_user_merchant_id"), ["merchant_id"], unique=False)

    op.create_table(
        "shop_hourly_orders",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("hour", sa.Integer(), nullable=False),
        sa.Column("orders", sa.Integer(), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_hourly_orders_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_hourly_orders")),
        sa.UniqueConstraint("store_id", "on_date", "hour", name=op.f("uq_shop_hourly_orders_store_id")),
    )
    with op.batch_alter_table("shop_hourly_orders", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_hourly_orders_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_product",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("barcode", sa.String(length=40), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False),
        sa.Column("price_fen", sa.Integer(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_product_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_product")),
        sa.UniqueConstraint("store_id", "name", name=op.f("uq_shop_product_store_id")),
    )
    with op.batch_alter_table("shop_product", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_product_store_id"), ["store_id"], unique=False)

    op.create_table(
        "grid_visit",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("staff_id", sa.Integer(), nullable=False),
        sa.Column("house_id", sa.Integer(), nullable=False),
        sa.Column("resident_id", sa.Integer(), nullable=True),
        sa.Column("visited_at", sa.DateTime(), nullable=False),
        sa.Column("topic", sa.String(length=20), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("needs", sa.Text(), nullable=False),
        sa.Column("follow_up", sa.Text(), nullable=False),
        sa.Column("follow_up_on", sa.Date(), nullable=True),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.Column("ticket_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["house_id"], ["house.id"], name=op.f("fk_grid_visit_house_id_house")),
        sa.ForeignKeyConstraint(["resident_id"], ["resident.id"], name=op.f("fk_grid_visit_resident_id_resident")),
        sa.ForeignKeyConstraint(["staff_id"], ["staff.id"], name=op.f("fk_grid_visit_staff_id_staff")),
        sa.ForeignKeyConstraint(["ticket_id"], ["ticket.id"], name=op.f("fk_grid_visit_ticket_id_ticket")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_grid_visit")),
    )
    with op.batch_alter_table("grid_visit", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_grid_visit_follow_up_on"), ["follow_up_on"], unique=False)
        batch_op.create_index(batch_op.f("ix_grid_visit_house_id"), ["house_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_grid_visit_staff_id"), ["staff_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_grid_visit_visited_at"), ["visited_at"], unique=False)

    op.create_table(
        "marketing_content",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("merchant_id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=True),
        sa.Column("channel", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("product_ids", sa.JSON(), nullable=False),
        sa.Column("brief", sa.JSON(), nullable=False),
        sa.Column("flagged", sa.JSON(), nullable=False),
        sa.Column("ai_generated", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("confirmed_by", sa.Integer(), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(), nullable=True),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["confirmed_by"], ["merchant_user.id"], name=op.f("fk_marketing_content_confirmed_by_merchant_user")
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["merchant_user.id"], name=op.f("fk_marketing_content_created_by_merchant_user")
        ),
        sa.ForeignKeyConstraint(
            ["merchant_id"], ["merchant.id"], name=op.f("fk_marketing_content_merchant_id_merchant")
        ),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_marketing_content_store_id_merchant_store")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_marketing_content")),
    )
    with op.batch_alter_table("marketing_content", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_marketing_content_merchant_id"), ["merchant_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_marketing_content_status"), ["status"], unique=False)

    op.create_table(
        "shop_sales_period",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("store_id", sa.Integer(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=True),
        sa.Column("revenue_fen", sa.Integer(), nullable=True),
        sa.Column("orders", sa.Integer(), nullable=True),
        sa.Column("uploaded_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["file_id"], ["stored_file.id"], name=op.f("fk_shop_sales_period_file_id_stored_file")),
        sa.ForeignKeyConstraint(
            ["store_id"], ["merchant_store.id"], name=op.f("fk_shop_sales_period_store_id_merchant_store")
        ),
        sa.ForeignKeyConstraint(
            ["uploaded_by"], ["merchant_user.id"], name=op.f("fk_shop_sales_period_uploaded_by_merchant_user")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_sales_period")),
    )
    with op.batch_alter_table("shop_sales_period", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_sales_period_store_id"), ["store_id"], unique=False)

    op.create_table(
        "shop_sale",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("period_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("amount_fen", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["period_id"], ["shop_sales_period.id"], name=op.f("fk_shop_sale_period_id_shop_sales_period")
        ),
        sa.ForeignKeyConstraint(["product_id"], ["shop_product.id"], name=op.f("fk_shop_sale_product_id_shop_product")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_sale")),
    )
    with op.batch_alter_table("shop_sale", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_sale_period_id"), ["period_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_shop_sale_product_id"), ["product_id"], unique=False)

    op.create_table(
        "shop_stock",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("period_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["period_id"], ["shop_sales_period.id"], name=op.f("fk_shop_stock_period_id_shop_sales_period")
        ),
        sa.ForeignKeyConstraint(
            ["product_id"], ["shop_product.id"], name=op.f("fk_shop_stock_product_id_shop_product")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_shop_stock")),
        sa.UniqueConstraint("product_id", "on_date", name=op.f("uq_shop_stock_product_id")),
    )
    with op.batch_alter_table("shop_stock", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_shop_stock_product_id"), ["product_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("shop_stock", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_stock_product_id"))

    op.drop_table("shop_stock")
    with op.batch_alter_table("shop_sale", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_sale_product_id"))
        batch_op.drop_index(batch_op.f("ix_shop_sale_period_id"))

    op.drop_table("shop_sale")
    with op.batch_alter_table("shop_sales_period", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_sales_period_store_id"))

    op.drop_table("shop_sales_period")
    with op.batch_alter_table("marketing_content", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_marketing_content_status"))
        batch_op.drop_index(batch_op.f("ix_marketing_content_merchant_id"))

    op.drop_table("marketing_content")
    with op.batch_alter_table("grid_visit", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_grid_visit_visited_at"))
        batch_op.drop_index(batch_op.f("ix_grid_visit_staff_id"))
        batch_op.drop_index(batch_op.f("ix_grid_visit_house_id"))
        batch_op.drop_index(batch_op.f("ix_grid_visit_follow_up_on"))

    op.drop_table("grid_visit")
    with op.batch_alter_table("shop_product", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_product_store_id"))

    op.drop_table("shop_product")
    with op.batch_alter_table("shop_hourly_orders", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_shop_hourly_orders_store_id"))

    op.drop_table("shop_hourly_orders")
    with op.batch_alter_table("merchant_user", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_merchant_user_merchant_id"))

    op.drop_table("merchant_user")
    with op.batch_alter_table("drawing_work", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_drawing_work_status"))
        batch_op.drop_index(batch_op.f("ix_drawing_work_house_id"))
        batch_op.drop_index(batch_op.f("ix_drawing_work_created_at"))

    op.drop_table("drawing_work")
    with op.batch_alter_table("child_guardian", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_child_guardian_resident_id"))
        batch_op.drop_index(batch_op.f("ix_child_guardian_child_id"))

    op.drop_table("child_guardian")
    with op.batch_alter_table("parcel", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_parcel_status"))
        batch_op.drop_index(batch_op.f("ix_parcel_phone_tail"))
        batch_op.drop_index(batch_op.f("ix_parcel_in_at"))
        batch_op.drop_index(batch_op.f("ix_parcel_house_id"))

    op.drop_table("parcel")
    with op.batch_alter_table("merchant_store", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_merchant_store_merchant_id"))

    op.drop_table("merchant_store")
    with op.batch_alter_table("life_worker", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_life_worker_provider_id"))

    op.drop_table("life_worker")
    with op.batch_alter_table("life_price", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_life_price_provider_id"))

    op.drop_table("life_price")
    with op.batch_alter_table("child_profile", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_child_profile_house_id"))

    op.drop_table("child_profile")
    with op.batch_alter_table("policy_material", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_policy_material_policy_id"))

    op.drop_table("policy_material")
    with op.batch_alter_table("policy_condition", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_policy_condition_policy_id"))

    op.drop_table("policy_condition")
    with op.batch_alter_table("policy_channel", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_policy_channel_policy_id"))

    op.drop_table("policy_channel")
    with op.batch_alter_table("merchant", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_merchant_status"))

    op.drop_table("merchant")
    with op.batch_alter_table("life_provider", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_life_provider_status"))

    op.drop_table("life_provider")
    with op.batch_alter_table("policy", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_policy_status"))
        batch_op.drop_index(batch_op.f("ix_policy_audience"))

    op.drop_table("policy")
