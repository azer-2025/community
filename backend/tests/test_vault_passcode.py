from contextlib import contextmanager
from datetime import timedelta
from hashlib import sha256
from secrets import token_bytes
from types import SimpleNamespace
from uuid import uuid4

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import select
from test_vault_capsule import AGREE, CAPSULE, CARD, CONSENT
from test_vault_capsule import pilot as pilot
from test_vault_capsule import vault_pilot as vault_pilot
from test_vault_documents import ITEMS, PDF, TITLE, upload
from test_vault_documents import objects as objects

from app import config
from app.models.vault import VaultBoxLock, VaultBoxUnlock, VaultDocument, VaultKeySalt
from app.rules import vault as rules
from app.services import jobs, notify_providers, phone_code, vault, vault_documents, vault_passcode
from app.storage import client as storage
from app.timeutil import utcnow

PIN = "406273"
PIN2 = "908071"
PASSCODE = "/api/vault/passcode"
VERIFY, LOCK = f"{PASSCODE}/verify", f"{PASSCODE}/lock"
RESET_CODE, RESET = f"{PASSCODE}/reset/code", f"{PASSCODE}/reset"


def token_of(result):
    assert result.status_code == 200, result.text
    assert result.headers["Cache-Control"] == "private, no-store"
    assert len(result.json()["unlock_token"]) == 64
    return result.json()["unlock_token"]


def unlocked(headers, token):
    return {**headers, "X-Vault-Unlock": token}


def legacy_document(factory, objects):
    """旧版证件元数据与原件都使用已经存在的派生密钥。"""
    with factory.begin() as db:
        salt = VaultKeySalt(house_id=1, household="owner")
        db.add(salt)
        db.flush()
        key = vault.household_key(salt, purpose="document")
        row = VaultDocument(
            id=uuid4().hex,
            house_id=1,
            household="owner",
            key_version=salt.key_version,
            size_bytes=len(PDF),
            status=vault_documents.READY,
            content_nonce=token_bytes(12),
        )
        vault_documents._set_metadata(
            row,
            key,
            {
                "category": "property",
                "title": TITLE,
                "filename": "legacy.pdf",
                "content_type": "application/pdf",
                "note": "",
            },
        )
        objects.put(
            vault_documents.BUCKET,
            f"documents/{row.id}.bin",
            AESGCM(key).encrypt(row.content_nonce, PDF, vault_documents._aad(row, "content")),
            "application/octet-stream",
        )
        db.add(row)
    return row.id, key


def test_wraps_existing_key_and_requires_session_on_all_operations(vault_pilot, objects):
    client, factory, headers, _ = vault_pilot
    elder = headers["elder"]
    path_id, legacy_key = legacy_document(factory, objects)
    path = f"{ITEMS}/{path_id}"
    assert client.get(path + "/content", headers=elder).content == PDF
    assert client.post(PASSCODE, headers=headers["same"], json={"passcode": PIN}).status_code == 403
    assert client.post(PASSCODE, headers=headers["tenant"], json={"passcode": PIN}).status_code == 403
    initial = token_of(client.post(PASSCODE, headers=elder, json={"passcode": PIN}))
    first = unlocked(elder, initial)
    assert client.get(path + "/content", headers=first).content == PDF
    with factory() as db:
        box = db.scalars(select(VaultBoxLock)).one()
        assert box.passcode_salt and box.wrapped_key != legacy_key and PIN.encode() not in box.wrapped_key
        grant = db.scalars(select(VaultBoxUnlock)).one()
        assert grant.token_hash == sha256(initial.encode()).hexdigest()
        assert initial.encode() not in grant.wrapped_key and legacy_key not in grant.wrapped_key

    overview = client.get(ITEMS, headers=elder).json()
    assert overview["passcode_enabled"] and not overview["unlocked"]
    assert overview["items"] == [] and overview["used_bytes"] == 0
    for method, suffix in (("GET", ""), ("GET", "/content"), ("PATCH", ""), ("DELETE", "")):
        args = {"json": {"title": "禁止绕过"}} if method == "PATCH" else {}
        assert client.request(method, path + suffix, headers=elder, **args).status_code == 423
    assert upload(client, elder).status_code == 423
    assert client.get(path + "/content", headers={**elder, "X-Vault-Passcode": PIN}).status_code == 423
    assert client.get(path + "/content", headers=unlocked(headers["same"], initial)).status_code == 423
    assert client.get(path + "/content", headers=unlocked(headers["child"], initial)).status_code == 404
    second = token_of(client.post(VERIFY, headers=headers["same"], json={"passcode": PIN}))
    family = unlocked(headers["same"], second)
    assert client.get(path + "/content", headers=family).content == PDF
    assert client.post(LOCK, headers=first).status_code == 204
    assert client.get(path, headers=first).status_code == 423
    assert client.get(path, headers=family).status_code == 200

    first = unlocked(elder, token_of(client.post(VERIFY, headers=elder, json={"passcode": PIN})))
    replacement = token_of(client.post(PASSCODE, headers=first, json={"passcode": PIN2}))
    assert client.get(path, headers=first).status_code == 423
    assert client.get(path, headers=family).status_code == 423
    assert client.post(VERIFY, headers=elder, json={"passcode": PIN}).json()["code"] == "vault_passcode_incorrect"
    assert client.get(path + "/content", headers=unlocked(elder, replacement)).content == PDF


def test_backoff_is_shared_between_members_and_expiry_needs_unlock(vault_pilot, monkeypatch):
    client, _, headers, _ = vault_pilot
    now = utcnow()
    monkeypatch.setattr(vault_passcode, "utcnow", lambda: now)
    elder, member = headers["elder"], headers["same"]
    token = token_of(client.post(PASSCODE, headers=elder, json={"passcode": PIN}))
    for actor in (elder, member):
        wrong = client.post(VERIFY, headers=actor, json={"passcode": PIN2})
        assert wrong.status_code == 403 and wrong.json()["code"] == "vault_passcode_incorrect"
    limited = client.post(VERIFY, headers=member, json={"passcode": PIN2})
    assert limited.status_code == 429 and limited.headers["Retry-After"] == "15"
    assert client.get(ITEMS, headers=elder).json()["remaining_lock_seconds"] == rules.PASSCODE_BACKOFF_INITIAL
    assert client.post(VERIFY, headers=elder, json={"passcode": PIN}).status_code == 429
    now += timedelta(seconds=rules.PASSCODE_BACKOFF_INITIAL)
    limited = client.post(VERIFY, headers=member, json={"passcode": PIN2})
    assert limited.json()["detail"]["remaining_lock_seconds"] == 2 * rules.PASSCODE_BACKOFF_INITIAL
    now += timedelta(seconds=2 * rules.PASSCODE_BACKOFF_INITIAL)
    accepted = token_of(client.post(VERIFY, headers=elder, json={"passcode": PIN}))
    assert client.post(VERIFY, headers=member, json={"passcode": PIN2}).status_code == 403
    now += timedelta(minutes=rules.PASSCODE_SESSION_MINUTES)
    for value in (token, accepted):
        assert not client.get(ITEMS, headers=unlocked(elder, value)).json()["unlocked"]


def test_does_not_release_preview_if_session_is_revoked_during_read(vault_pilot, objects, monkeypatch):
    client, _, headers, _ = vault_pilot
    elder = headers["elder"]
    item = upload(client, elder).json()
    grant = unlocked(elder, token_of(client.post(PASSCODE, headers=elder, json={"passcode": PIN})))

    @contextmanager
    def revoke_during_read(bucket, key):
        assert client.post(LOCK, headers=grant).status_code == 204
        with objects.open(bucket, key) as stream:
            yield stream

    monkeypatch.setattr(storage, "open_object", revoke_during_read)
    result = client.get(f"{ITEMS}/{item['id']}/content", headers=grant)
    assert result.status_code == 423 and b"SYNTHETIC-PRIVATE-DOCUMENT" not in result.content


def test_does_not_release_preview_if_box_is_reset_during_read(vault_pilot, objects, monkeypatch):
    client, _, headers, ids = vault_pilot
    elder = headers["elder"]
    phone = f"1000000{ids['elder']:04d}"
    monkeypatch.setattr(config, "RESIDENT_CODE_SMS_TEMPLATE", "test-template")
    monkeypatch.setattr(notify_providers, "enabled", lambda: True)
    sent = []

    def deliver(target, template, params):
        sent.append((target, params["code"]))
        return SimpleNamespace(ok=True)

    monkeypatch.setattr(notify_providers, "send_sms", deliver)
    item = upload(client, elder).json()
    grant = unlocked(elder, token_of(client.post(PASSCODE, headers=elder, json={"passcode": PIN})))
    assert client.post(RESET_CODE, headers=elder, json={"phone": phone}).status_code == 200
    reset = {"phone": phone, "code": sent[-1][1], "confirm_clear_box": True}

    @contextmanager
    def reset_during_read(bucket, key):
        assert client.post(RESET, headers=elder, json=reset).status_code == 204
        with objects.open(bucket, key) as stream:
            yield stream

    monkeypatch.setattr(storage, "open_object", reset_during_read)
    result = client.get(f"{ITEMS}/{item['id']}/content", headers=grant)
    assert result.status_code == 404 and b"SYNTHETIC-PRIVATE-DOCUMENT" not in result.content


def test_reset_requires_bound_owner_and_its_own_sms_challenge(vault_pilot, objects, monkeypatch):
    client, factory, headers, ids = vault_pilot
    elder, family = headers["elder"], headers["same"]
    phone = f"1000000{ids['elder']:04d}"
    other_phone = f"1000000{ids['same']:04d}"
    monkeypatch.setattr(config, "RESIDENT_CODE_SMS_TEMPLATE", "test-template")
    monkeypatch.setattr(notify_providers, "enabled", lambda: True)
    sent = []

    def deliver(target, template, params):
        sent.append((target, params["code"]))
        return SimpleNamespace(ok=True)

    monkeypatch.setattr(notify_providers, "send_sms", deliver)
    assert client.post(CONSENT, headers=elder, json=AGREE).status_code == 200
    assert client.put(CAPSULE, headers=elder, json=CARD).status_code == 200
    item = upload(client, elder).json()
    path = f"{ITEMS}/{item['id']}"
    prior = unlocked(elder, token_of(client.post(PASSCODE, headers=elder, json={"passcode": PIN})))
    with factory() as db:
        box = db.scalars(select(VaultBoxLock)).one()
        salt = db.scalars(select(VaultKeySalt)).one()
        old_key = vault_passcode._box_key(box, vault_passcode._pin_cipher(salt, box.passcode_salt, PIN))
        assert old_key != vault.household_key(salt, purpose="document")
        binding_code = phone_code.send(db, phone, "resident_login")
    assert client.post(RESET_CODE, headers=family, json={"phone": phone}).status_code == 403
    assert client.post(RESET_CODE, headers=elder, json={"phone": other_phone}).status_code == 403
    assert client.post(RESET_CODE, headers=elder, json={"phone": phone}).json() == {"ok": True}
    assert sent[-1][0] == phone and len(sent) == 2
    sms_code = sent[-1][1]
    body = {"phone": phone, "code": sms_code, "confirm_clear_box": True}
    assert client.post(RESET, headers=family, json=body).status_code == 403
    assert client.post(RESET, headers=elder, json={**body, "confirm_clear_box": False}).status_code == 422
    # 不同用途验证码即使六位数字碰巧相同，也不能靠登录用途签发；此处保证试错的数字不同。
    wrong = binding_code if binding_code != sms_code else "000000" if sms_code != "000000" else "111111"
    assert client.post(RESET, headers=elder, json={**body, "code": wrong}).status_code == 400
    assert client.get(path + "/content", headers=prior).content == PDF
    assert client.post(RESET, headers=elder, json=body).status_code == 204
    assert client.post(RESET, headers=elder, json=body).status_code == 409
    assert client.get(path + "/content", headers=prior).status_code == 404
    view = client.get(ITEMS, headers=elder).json()
    assert view["items"] == [] and view["used_bytes"] == 0 and view["key_version"] == item["key_version"] + 1
    assert client.get(CAPSULE, headers=elder).json()["capsule"] == CARD
    with factory() as db:
        box = db.scalars(select(VaultBoxLock)).one()
        salt = db.scalars(select(VaultKeySalt)).one()
        assert old_key != vault_passcode._box_key(box, vault_passcode._master_cipher(salt))
        assert list(db.scalars(select(VaultBoxUnlock))) == []
        assert jobs.run("vault.documents_cleanup", utcnow(), db=db).count == 1
    assert not objects.objects
    assert upload(client, elder).json()["key_version"] == view["key_version"]
