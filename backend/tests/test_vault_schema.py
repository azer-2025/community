"""BE-19：家庭私档核心表的结构边界。"""

from pathlib import Path

from sqlalchemy import LargeBinary

from app.db import Base
from app.models.vault import VaultCapsule, VaultEmergencyToken, VaultHealthConsent, VaultKeySalt


def test_vault_core_tables_are_registered_and_sensitive_payloads_are_binary():
    expected = {"vault_key_salt", "vault_capsule", "vault_health_consent", "vault_emergency_token"}
    assert expected <= set(Base.metadata.tables)

    capsule = VaultCapsule.__table__
    assert isinstance(capsule.c.payload_ciphertext.type, LargeBinary)
    assert isinstance(capsule.c.payload_nonce.type, LargeBinary)
    assert {
        "blood_type",
        "allergies",
        "conditions",
        "implants",
        "emergency_med_location",
        "entry_guide",
        "emergency_contact",
    }.isdisjoint(capsule.c.keys())
    assert {constraint.name for constraint in capsule.constraints} >= {"uq_vault_capsule_member"}

    salt = VaultKeySalt.__table__
    consent = VaultHealthConsent.__table__
    token = VaultEmergencyToken.__table__
    assert {constraint.name for constraint in salt.constraints} >= {"uq_vault_key_salt_scope"}
    assert {constraint.name for constraint in consent.constraints} >= {"uq_vault_health_consent_member"}
    assert token.c.token_hash.unique is True
    assert {"ix_vault_emergency_token_alert", "ix_vault_emergency_token_expires"} <= {
        index.name for index in token.indexes
    }


def test_vault_api_prefix_is_registered_as_future_resident_service():
    doc = (Path(__file__).resolve().parents[2] / "docs" / "resident-api.md").read_text(encoding="utf-8")
    assert "家庭私档与急救卡" in doc
    assert "`/api/vault`" in doc
    assert "`backend/app/routers/vault.py`（待做）" in doc
