"""证件箱二次口令、短期解锁凭据与户主短信重置。"""

import hmac
from dataclasses import dataclass
from datetime import datetime, timedelta
from hashlib import pbkdf2_hmac, sha256
from math import ceil
from secrets import token_bytes, token_hex

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .. import config
from ..errors import Fail
from ..models.houses import Resident
from ..models.vault import VaultBoxLock, VaultBoxUnlock, VaultDocument, VaultKeySalt
from ..rules import vault as rules
from ..timeutil import iso, utcnow
from . import family_care, jobs, phone_code, vault

RESET_PURPOSE = "vault_box_reset"


@dataclass(frozen=True)
class Access:
    version: int
    key: bytes | None = None
    enabled: bool = False
    locked_until: datetime | None = None
    expires_at: datetime | None = None

    @property
    def unlocked(self) -> bool:
        return not self.enabled or self.key is not None


def _box(db: Session, scope: dict) -> VaultBoxLock | None:
    return db.scalar(select(VaultBoxLock).filter_by(**scope).execution_options(populate_existing=True))


def _salt(db: Session, scope: dict, *, create: bool = False) -> VaultKeySalt | None:
    salt = vault._salt(db, scope)
    if salt is None and create:
        salt = VaultKeySalt(**scope)
        db.add(salt)
        db.flush()
    return salt


def _wrap_aad(box: VaultBoxLock) -> bytes:
    return f"community/vault/box/v1/{box.house_id}/{box.household}/{box.key_version}".encode()


def _pin_cipher(salt: VaultKeySalt, passcode_salt: bytes, pin: str) -> AESGCM:
    pepper = vault.household_key(salt, purpose="document-pin-pepper")
    material = hmac.digest(pepper, pin.encode(), "sha256")
    return AESGCM(pbkdf2_hmac("sha256", material, passcode_salt, rules.PASSCODE_KDF_ITERATIONS))


def _master_cipher(salt: VaultKeySalt) -> AESGCM:
    return AESGCM(vault.household_key(salt, purpose="document-wrap"))


def _box_key(box: VaultBoxLock, cipher: AESGCM) -> bytes:
    return cipher.decrypt(box.wrap_nonce, box.wrapped_key, _wrap_aad(box))


def _wrap(box: VaultBoxLock, cipher: AESGCM, key: bytes) -> None:
    box.wrap_nonce = token_bytes(12)
    box.wrapped_key = cipher.encrypt(box.wrap_nonce, key, _wrap_aad(box))
    box.failed_attempts = 0
    box.locked_until = None


def _session_cipher(salt: VaultKeySalt, token: str) -> AESGCM:
    key = vault.household_key(salt, purpose="document-session")
    return AESGCM(hmac.digest(key, token.encode(), "sha256"))


def _session_aad(session: VaultBoxUnlock, version: int) -> bytes:
    return f"{session.box_id}/{session.resident_id}/{version}/{session.expires_at.isoformat()}".encode()


def _issue(db: Session, me: Resident, box: VaultBoxLock, salt: VaultKeySalt, key: bytes) -> dict:
    token = token_hex(32)
    now = utcnow()
    session = VaultBoxUnlock(
        token_hash=sha256(token.encode()).hexdigest(),
        box_id=box.id,
        resident_id=me.id,
        expires_at=now + timedelta(minutes=rules.PASSCODE_SESSION_MINUTES),
        key_nonce=token_bytes(12),
    )
    session.wrapped_key = _session_cipher(salt, token).encrypt(
        session.key_nonce, key, _session_aad(session, box.key_version)
    )
    db.add(session)
    db.commit()
    return {"unlock_token": token, "unlocked_until": iso(session.expires_at)}


def access(db: Session, me: Resident, token: str, *, allow_locked: bool = False, create_salt: bool = False) -> Access:
    scope = vault._scope(me)
    box = _box(db, scope)
    salt = _salt(db, scope, create=create_salt)
    if box is None:
        if create_salt and db.scalar(select(VaultDocument.id).filter_by(**scope).limit(1)) is None:
            box = VaultBoxLock(**scope, key_version=salt.key_version)
            key = token_bytes(32)
            _wrap(box, _master_cipher(salt), key)
            db.add(box)
            db.flush()
            return Access(box.key_version, key)
        return Access(salt.key_version, vault.household_key(salt, purpose="document")) if salt else Access(1)
    if salt is None:
        raise HTTPException(503, "证件箱密钥不可用")
    if box.passcode_salt is None:
        try:
            return Access(box.key_version, _box_key(box, _master_cipher(salt)))
        except InvalidTag as exc:
            raise HTTPException(503, "证件箱密钥不可用") from exc
    session = (
        db.get(VaultBoxUnlock, sha256(token.encode()).hexdigest(), populate_existing=True) if len(token) == 64 else None
    )
    if session and session.box_id == box.id and session.resident_id == me.id and session.expires_at > utcnow():
        try:
            key = _session_cipher(salt, token).decrypt(
                session.key_nonce, session.wrapped_key, _session_aad(session, box.key_version)
            )
        except InvalidTag as exc:
            raise HTTPException(423, "请重新解锁机密证件箱") from exc
        return Access(box.key_version, key, True, expires_at=session.expires_at)
    if allow_locked:
        return Access(box.key_version, enabled=True, locked_until=box.locked_until)
    raise HTTPException(423, "请先解锁机密证件箱")


def owner(me: Resident) -> bool:
    return me.relation == "业主"


def _lock(db: Session, me: Resident, *, owner_only: bool = False) -> Resident:
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    if owner_only and not owner(me):
        raise HTTPException(403, "只有已绑定的户主可以管理二次口令")
    return me


def configure(db: Session, me: Resident, token: str, pin: str) -> dict:
    me = _lock(db, me, owner_only=True)
    scope = vault._scope(me)
    current = access(db, me, token, create_salt=True)
    salt = _salt(db, scope)
    box = _box(db, scope)
    if box is None:
        box = VaultBoxLock(**scope, key_version=current.version)
        db.add(box)
    box.passcode_salt = token_bytes(32)
    _wrap(box, _pin_cipher(salt, box.passcode_salt, pin), current.key)
    db.flush()
    db.execute(delete(VaultBoxUnlock).filter_by(box_id=box.id))
    return _issue(db, me, box, salt, current.key)


def remaining_seconds(until: datetime | None) -> int:
    return max(0, ceil((until - utcnow()).total_seconds())) if until else 0


def _backoff(until: datetime) -> Fail:
    seconds = remaining_seconds(until)
    error = Fail(
        429,
        f"二次口令暂时锁定，请在 {seconds} 秒后重试",
        code="vault_passcode_backoff",
        details={"remaining_lock_seconds": seconds, "locked_until": iso(until)},
    )
    error.headers = {"Retry-After": str(seconds)}
    return error


def verify(db: Session, me: Resident, pin: str) -> dict:
    me = _lock(db, me)
    scope = vault._scope(me)
    box, salt = _box(db, scope), _salt(db, scope)
    if box is None or box.passcode_salt is None:
        raise HTTPException(409, "证件箱尚未设置二次口令")
    if salt is None:
        raise HTTPException(503, "证件箱密钥不可用")
    if remaining_seconds(box.locked_until):
        raise _backoff(box.locked_until)
    try:
        key = _box_key(box, _pin_cipher(salt, box.passcode_salt, pin))
    except InvalidTag as exc:
        threshold = rules.PASSCODE_FAILURE_THRESHOLD
        box.failed_attempts = min(box.failed_attempts + 1, threshold + rules.PASSCODE_BACKOFF_MAX.bit_length())
        if box.failed_attempts >= threshold:
            seconds = min(
                rules.PASSCODE_BACKOFF_MAX, rules.PASSCODE_BACKOFF_INITIAL * 2 ** (box.failed_attempts - threshold)
            )
            box.locked_until = utcnow() + timedelta(seconds=seconds)
            db.commit()
            raise _backoff(box.locked_until) from exc
        db.commit()
        raise Fail(403, "二次口令不正确", code="vault_passcode_incorrect") from exc
    box.failed_attempts = 0
    box.locked_until = None
    return _issue(db, me, box, salt, key)


def lock(db: Session, me: Resident, token: str) -> None:
    me = _lock(db, me)
    box = _box(db, vault._scope(me))
    if box and len(token) == 64:
        db.execute(
            delete(VaultBoxUnlock).filter_by(
                box_id=box.id, resident_id=me.id, token_hash=sha256(token.encode()).hexdigest()
            )
        )
    db.commit()


def _reset_target(db: Session, me: Resident, phone: str) -> tuple[Resident, dict, VaultBoxLock, str]:
    me = _lock(db, me, owner_only=True)
    if not hmac.compare_digest(me.phone.encode(), phone.encode()):
        raise HTTPException(403, "请输入当前户主账号绑定的手机号")
    scope = vault._scope(me)
    box = _box(db, scope)
    if box is None or box.passcode_salt is None:
        raise HTTPException(409, "证件箱尚未设置二次口令")
    binding = f"{me.id}:{box.id}:{box.passcode_salt.hex()}"
    return me, scope, box, binding


def send_reset_code(db: Session, me: Resident, phone: str) -> dict:
    _, _, _, binding = _reset_target(db, me, phone)
    demo = config.DEV_MODE and phone in config.RESIDENT_LOGIN_DEMO_PHONES
    code = phone_code.send(db, phone, RESET_PURPOSE, binding=binding, require_sms=not demo)
    return {"dev_code": code} if demo else {"ok": True}


def reset(db: Session, me: Resident, phone: str, code: str) -> None:
    from .vault_documents import DELETING

    _, scope, box, binding = _reset_target(db, me, phone)
    sms = phone_code.check(db, phone, RESET_PURPOSE, code, binding=binding)
    salt = _salt(db, scope)
    if salt is None:
        raise HTTPException(503, "证件箱密钥不可用")
    box.passcode_salt = None
    box.key_version += 1
    _wrap(box, _master_cipher(salt), token_bytes(32))
    db.execute(delete(VaultBoxUnlock).filter_by(box_id=box.id))
    db.execute(update(VaultDocument).filter_by(**scope).values(status=DELETING))
    phone_code.use(db, sms)
    db.commit()


@jobs.every("vault.unlock_cleanup", hours=1)
def cleanup(db: Session, now: datetime) -> int:
    """清除已到期的证件箱解锁凭据。"""
    return db.execute(delete(VaultBoxUnlock).where(VaultBoxUnlock.expires_at <= now)).rowcount
