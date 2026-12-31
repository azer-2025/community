"""迁移与 app/models/ 必须一致：改了表结构没写迁移，这里会失败。"""

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect, select

from app import (
    db,
    models,  # noqa: F401
)
from app.db import Base, engine
from app.models.vault import VaultDocument
from app.schema import alembic_config, current_revision, head_revision


def test_single_head_and_db_at_head():
    # 两人各加一个迁移没合并时会有两个 head，head_revision() 直接报错
    assert current_revision() == head_revision()


def test_models_match_migrations():
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
    assert diff == [], (
        "app/models/ 与迁移不一致，请运行 python -m alembic revision --autogenerate -m 说明 生成迁移：" + repr(diff)
    )


def test_shop_pay_mode_default_is_online():
    """0117：新门店默认线上付；旧门店数据不在这条迁移里改。"""
    with engine.connect() as conn:
        columns = {c["name"]: c for c in inspect(conn).get_columns("merchant_store")}
    assert "online" in str(columns["pay_mode"]["default"])


def test_recovers_legacy_0080_vault_stamp_without_dropping_data(tmp_path, monkeypatch):
    legacy_engine = create_engine(f"sqlite:///{tmp_path / 'ambiguous.db'}")
    monkeypatch.setattr(db, "engine", legacy_engine)
    config = alembic_config()
    config.attributes["configure_logger"] = False
    table = VaultDocument.__table__
    marker = b"preserve-existing-ciphertext"
    try:
        command.upgrade(config, "0079")
        with legacy_engine.begin() as conn:
            table.create(conn)
            conn.execute(
                table.insert().values(
                    id="a" * 32,
                    house_id=1,
                    household="owner",
                    key_version=1,
                    size_bytes=12,
                    metadata_ciphertext=marker,
                    metadata_nonce=b"n" * 12,
                    content_nonce=b"c" * 12,
                    status="ready",
                )
            )
        command.stamp(config, "0080")
        command.upgrade(config, "0082")
        with legacy_engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == "0082"
            assert "credit_ledger" in inspect(conn).get_table_names()

        command.upgrade(config, "head")
        with legacy_engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == head_revision()
            assert {"credit_hold", "credit_hold_line", "vault_document", "vault_box_lock", "vault_box_unlock"} <= set(
                inspect(conn).get_table_names()
            )
            assert conn.scalar(select(table.c.metadata_ciphertext)) == marker
    finally:
        legacy_engine.dispose()
