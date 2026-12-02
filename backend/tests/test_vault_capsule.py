from concurrent.futures import ThreadPoolExecutor
from secrets import token_hex
from threading import Barrier

import pytest
from cryptography.exceptions import InvalidTag
from fastapi import HTTPException
from sqlalchemy import func, select
from test_family_care_pilot import pilot as pilot
from test_family_care_pilot import set_pilot

from app import config
from app.models.alerts import Alert
from app.models.vault import VaultCapsule, VaultEmergencyToken, VaultHealthConsent, VaultKeySalt
from app.rules import vault as rules
from app.services import vault
from app.timeutil import utcnow

CAPSULE = "/api/vault/capsule"
CONSENT = f"{CAPSULE}/consent"
AGREE = {"agreed": True, "version": rules.CONSENT_VERSION}
CARD = {
    "blood_type": "A型",
    "allergies": ["测试专用过敏原"],
    "no_known_allergy": False,
    "conditions": ["测试专用基础病"],
    "implants": ["冠脉支架"],
    "emergency_med_location": "床头柜",
    "include_active_medications": True,
    "allow_auto_break_glass": False,
    "entry_guide": "请先联系家人",
    "emergency_contact": {"name": "测试联系人", "relation": "家人", "phone": "10000000001"},
    "source": "manual",
}


@pytest.fixture
def vault_pilot(pilot, monkeypatch):
    client, _, headers, _ = pilot
    monkeypatch.setattr(config, "VAULT_MASTER_KEY", token_hex(32))
    for building in (1, 2):
        assert set_pilot(client, headers, building).status_code == 200
    return pilot


def test_capsule_lifecycle_and_household_permissions(vault_pilot):
    client, factory, headers, ids = vault_pilot
    patient, family, tenant, other = (headers[user] for user in ("elder", "same", "tenant", "child"))
    path = f"{CAPSULE}?member_id={ids['elder']}"
    agreement_path = f"{CONSENT}?member_id={ids['elder']}"
    member = {"member_id": ids["elder"]}

    assert client.get(CAPSULE).status_code == 401
    assert client.get(CAPSULE, headers=headers["duty"]).status_code == 401
    assert client.get(CAPSULE, headers=headers["outside"]).json()["code"] == "pilot_not_open"
    initial = client.get(CAPSULE, headers=patient)
    assert initial.headers["Cache-Control"] == "private, no-store"
    assert initial.json()["consented"] is False and initial.json()["capsule"] is None
    assert client.put(CAPSULE, headers=patient, json=CARD).status_code == 403
    assert client.put(CAPSULE, headers=family, json={**CARD, **member}).status_code == 403
    assert client.post(CONSENT, headers=family, json={**AGREE, **member}).status_code == 403
    assert client.post(CONSENT, headers=patient, json={**AGREE, "agreed": False}).status_code == 400
    assert client.post(CONSENT, headers=patient, json={**AGREE, "version": 99}).status_code == 409
    assert client.post(CONSENT, headers=patient, json=AGREE).json()["capsule"] is None

    saved = client.put(CAPSULE, headers=patient, json=CARD)
    assert saved.status_code == 200, saved.text
    view = saved.json()
    assert view["capsule"] == CARD and view["confirmed_at"] and view["key_version"] == 1
    assert view["receipts"] == [] and view["pilot_enabled"] is True
    assert client.get(CAPSULE, headers=patient).json() == view
    assert client.post(CONSENT, headers=patient, json=AGREE).json() == view
    with factory() as db:
        capsule = db.scalars(select(VaultCapsule)).one()
        old_nonce = capsule.payload_nonce
        assert len(old_nonce) == 12 and capsule.key_version == view["key_version"]
        for sensitive in ("测试专用过敏原", "测试专用基础病", "测试联系人", "10000000001"):
            assert sensitive.encode() not in capsule.payload_ciphertext

    family_view = client.get(path, headers=family).json()
    assert family_view["capsule"] == CARD
    assert {m["id"] for m in family_view["members"]} == {ids["elder"], ids["same"]}
    assert client.delete(agreement_path, headers=family).status_code == 403
    assert (
        client.put(CAPSULE, headers=family, json={**CARD, **member, "allow_auto_break_glass": True}).status_code == 403
    )
    corrected = {**CARD, "entry_guide": "备用钥匙请找家人"}
    assert client.put(CAPSULE, headers=family, json={**corrected, **member}).json()["capsule"] == corrected
    for outsider in (tenant, other):
        assert client.get(path, headers=outsider).status_code == 404
        assert client.put(CAPSULE, headers=outsider, json={**CARD, **member}).status_code == 404

    with factory.begin() as db:
        capsule = db.scalars(select(VaultCapsule)).one()
        assert capsule.payload_nonce != old_nonce
        alert = Alert(elder_id=1, kind="sos")
        db.add(alert)
        db.flush()
        db.add(
            VaultEmergencyToken(
                token_hash=token_hex(32),
                capsule_id=capsule.id,
                alert_id=alert.id,
                resident_id=ids["elder"],
                house_id=capsule.house_id,
                household=capsule.household,
                expires_at=utcnow(),
            )
        )

    assert client.delete(agreement_path, headers=patient).status_code == 204
    assert client.delete(agreement_path, headers=patient).status_code == 204
    revoked = client.get(path, headers=family).json()
    assert revoked["consented"] is False and revoked["capsule"] is None
    assert {m["id"] for m in revoked["members"]} == {ids["same"]}
    assert client.put(CAPSULE, headers=family, json={**corrected, **member}).status_code == 403
    with factory() as db:
        assert db.scalars(select(VaultCapsule)).first() is None
        assert db.scalars(select(VaultEmergencyToken)).first() is None
        assert db.scalars(select(VaultHealthConsent)).one().revoked_at is not None
    assert client.post(CONSENT, headers=patient, json=AGREE).json()["capsule"] is None


@pytest.mark.parametrize(
    "invalid",
    [
        {"extra_diagnosis": "测试专用敏感文本"},
        {"allergies": ["测试专用敏感文本"], "no_known_allergy": True},
        {"entry_guide": "密码：１２３４５６"},
        {"entry_guide": "进门输入１２３４５６"},
        {"emergency_contact": {"phone": "不合法"}},
        {"include_active_medications": "true"},
        {"blood_type": "测试专用敏感文本"},
    ],
)
def test_capsule_rejects_invalid_fields_without_echoing_values(vault_pilot, invalid):
    client, factory, headers, _ = vault_pilot
    assert client.post(CONSENT, headers=headers["elder"], json=AGREE).status_code == 200
    rejected = client.put(CAPSULE, headers=headers["elder"], json=invalid)
    assert rejected.status_code == 422
    assert "测试专用敏感文本" not in rejected.text and "１２３４５６" not in rejected.text
    with factory() as db:
        assert db.scalars(select(VaultCapsule)).first() is None


def test_tampering_key_failure_and_revocation_in_closed_pilot(vault_pilot, monkeypatch):
    client, factory, headers, _ = vault_pilot
    patient = headers["elder"]
    assert client.post(CONSENT, headers=patient, json=AGREE).status_code == 200
    with monkeypatch.context() as patch:
        patch.setattr(config, "VAULT_MASTER_KEY", "")
        assert client.put(CAPSULE, headers=patient, json=CARD).status_code == 503
        with factory() as db:
            assert db.scalars(select(VaultKeySalt)).first() is None
    assert client.put(CAPSULE, headers=patient, json=CARD).status_code == 200
    with monkeypatch.context() as patch:
        patch.setattr(config, "VAULT_MASTER_KEY", token_hex(32))
        assert client.get(CAPSULE, headers=patient).status_code == 503
        assert client.put(CAPSULE, headers=patient, json=CARD).status_code == 503
    assert client.get(CAPSULE, headers=patient).json()["capsule"] == CARD
    with factory.begin() as db:
        row = db.scalars(select(VaultCapsule)).one()
        row.payload_ciphertext = row.payload_ciphertext[:-1] + bytes([row.payload_ciphertext[-1] ^ 1])
    denied = client.get(CAPSULE, headers=patient)
    assert denied.status_code == 503 and "测试专用" not in denied.text
    assert set_pilot(client, headers, 1, False, full=False).status_code == 200
    assert client.put(CAPSULE, headers=patient, json=CARD).json()["code"] == "pilot_not_open"
    monkeypatch.setattr(config, "VAULT_MASTER_KEY", "")
    assert client.delete(CONSENT, headers=patient).status_code == 204
    with factory() as db:
        assert db.scalars(select(VaultCapsule)).first() is None


def test_derived_key_and_authenticated_identity_are_isolated(vault_pilot):
    client, factory, headers, ids = vault_pilot
    for user in ("elder", "tenant", "child"):
        assert client.post(CONSENT, headers=headers[user], json=AGREE).status_code == 200
        assert client.put(CAPSULE, headers=headers[user], json=CARD).status_code == 200
    with factory() as db:
        salts = {(s.house_id, s.household): s for s in db.scalars(select(VaultKeySalt))}
        original, tenant, other = (salts[scope] for scope in ((1, "owner"), (1, "tenant"), (2, "owner")))
        assert len({s.salt for s in salts.values()}) == 3
        for different_scope in (tenant, other):
            # 复用同一盐时，房屋/住户组仍然参与 HKDF，且不靠 AAD 差异拒绝。
            different_scope.salt = original.salt
            row = db.scalar(select(VaultCapsule).where(VaultCapsule.resident_id == ids["elder"]))
            with pytest.raises(InvalidTag):
                vault._household_cipher(different_scope).decrypt(
                    row.payload_nonce, row.payload_ciphertext, vault._capsule_aad(original, ids["elder"])
                )
        row.resident_id = ids["same"]
        with pytest.raises(HTTPException) as exc:
            vault.decrypt_capsule(original, row)
        assert exc.value.status_code == 503


def test_parallel_first_saves_and_revocation(vault_pilot):
    client, factory, headers, _ = vault_pilot
    for user in ("elder", "same"):
        assert client.post(CONSENT, headers=headers[user], json=AGREE).status_code == 200

    def together(*calls):
        gate = Barrier(len(calls))

        def run(call):
            gate.wait(timeout=10)
            return call().status_code

        with ThreadPoolExecutor(max_workers=len(calls)) as pool:
            return list(pool.map(run, calls))

    assert together(
        lambda: client.put(CAPSULE, headers=headers["elder"], json=CARD),
        lambda: client.put(CAPSULE, headers=headers["same"], json=CARD),
    ) == [200, 200]
    write, revoke = together(
        lambda: client.put(CAPSULE, headers=headers["elder"], json=CARD),
        lambda: client.delete(CONSENT, headers=headers["elder"]),
    )
    assert write in (200, 403) and revoke == 204
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(VaultKeySalt)) == 1
        assert db.scalar(select(func.count()).select_from(VaultCapsule)) == 1
    assert client.get(CAPSULE, headers=headers["elder"]).json()["capsule"] is None
