"""急救卡的住户组隔离、单独同意和加密存储。"""

from datetime import datetime
from json import dumps, loads
from secrets import token_bytes

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .. import config
from ..models.houses import House, Resident
from ..models.vault import VaultCapsule, VaultHealthConsent, VaultKeySalt
from ..rules import vault as rules
from ..timeutil import iso, utcnow
from . import family_care, household


def household_key(salt: VaultKeySalt, *, purpose: str) -> bytes:
    # 空值、无效密钥均拒绝，不能回退到通用签名密钥或开发默认值。
    master = config.VAULT_MASTER_KEY
    try:
        raw = bytes.fromhex(master)
    except ValueError:
        raw = b""
    if len(master) != 64 or len(raw) != 32:
        raise HTTPException(503, "家庭私档主密钥未配置或格式有误")
    info = f"community/vault/{purpose}/v1/{salt.house_id}/{salt.household}/{salt.key_version}".encode()
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=salt.salt, info=info).derive(raw)


def _household_cipher(salt: VaultKeySalt) -> AESGCM:
    return AESGCM(household_key(salt, purpose="dek"))


def _capsule_aad(salt: VaultKeySalt, member_id: int) -> bytes:
    return f"community/vault/capsule/v1/{salt.house_id}/{salt.household}/{member_id}/{salt.key_version}".encode()


def encrypt_capsule(salt: VaultKeySalt, member_id: int, payload: dict) -> tuple[bytes, bytes]:
    nonce = token_bytes(12)
    plaintext = dumps(payload, ensure_ascii=False).encode()
    ciphertext = _household_cipher(salt).encrypt(nonce, plaintext, _capsule_aad(salt, member_id))
    return ciphertext, nonce


def decrypt_capsule(salt: VaultKeySalt | None, capsule: VaultCapsule) -> dict:
    if not salt or (salt.house_id, salt.household, salt.key_version) != (
        capsule.house_id,
        capsule.household,
        capsule.key_version,
    ):
        raise HTTPException(503, "急救卡密钥版本不可用")
    try:
        plaintext = _household_cipher(salt).decrypt(
            capsule.payload_nonce, capsule.payload_ciphertext, _capsule_aad(salt, capsule.resident_id)
        )
    except (InvalidTag, ValueError) as exc:
        raise HTTPException(503, "急救卡无法解密，请联系管理员") from exc
    return loads(plaintext)


def lock_house(db: Session, house_id: int) -> None:
    # 和本域其他写入共用房屋行锁。SQLite 与 PostgreSQL 都在读取同意、卡片和盐之前取锁。
    db.execute(update(House).where(House.id == house_id).values(id=House.id))


def _lock_household(db: Session, me: Resident) -> Resident:
    house_id = me.house_id
    lock_house(db, house_id)
    current = db.get(Resident, me.id, populate_existing=True)
    if current is None or not current.activated or current.house_id != house_id:
        raise HTTPException(401, "登录已失效，请重新打开")
    return current


def _scope(me: Resident) -> dict:
    return {"house_id": me.house_id, "household": household.group_of(me)}


def _member(db: Session, me: Resident, member_id: int | None) -> Resident:
    if member_id is None or member_id == me.id:
        return me
    other = db.get(Resident, member_id, populate_existing=True)
    if other is None or not other.activated or _scope(other) != _scope(me):
        raise HTTPException(404, "没有找到该同户成员")
    return other


def _require_self(me: Resident, member: Resident) -> None:
    if me.id != member.id:
        raise HTTPException(403, "健康信息单独同意须由本人操作")


def _active_consents(db: Session, scope: dict) -> dict[int, VaultHealthConsent]:
    rows = db.scalars(
        select(VaultHealthConsent)
        .filter_by(**scope, version=rules.CONSENT_VERSION)
        .where(VaultHealthConsent.revoked_at.is_(None))
    )
    return {row.resident_id: row for row in rows}


def _capsule(db: Session, scope: dict, member_id: int) -> VaultCapsule | None:
    return db.scalar(select(VaultCapsule).filter_by(**scope, resident_id=member_id))


def _salt(db: Session, scope: dict) -> VaultKeySalt | None:
    return db.scalar(select(VaultKeySalt).filter_by(**scope))


def _view(db: Session, me: Resident, member: Resident, pilot: dict) -> dict:
    from .vault_emergency import receipts

    scope = _scope(me)
    consents = _active_consents(db, scope)
    consent = consents.get(member.id)
    capsule = _capsule(db, scope, member.id) if consent else None
    salt = _salt(db, scope)
    return {
        **pilot,
        "member_id": member.id,
        "member_name": member.name,
        "house_label": me.house.label,
        "members": [
            {"id": row.id, "name": row.name, "relation": row.relation, "is_self": row.id == me.id}
            for row in household.members(db, me)
            if row.id == me.id or row.id in consents
        ],
        "consented": consent is not None,
        "consented_at": iso(consent.agreed_at) if consent else None,
        "consent_version": rules.CONSENT_VERSION,
        "capsule": decrypt_capsule(salt, capsule) if capsule else None,
        "key_version": salt.key_version if salt else 1,
        "confirmed_at": iso(capsule.confirmed_at) if capsule else None,
        "receipts": receipts(db, me.id) if member.id == me.id else [],
    }


def get_capsule(db: Session, me: Resident, member_id: int | None) -> dict:
    pilot = family_care.require_pilot_access(db, me)
    return _view(db, me, _member(db, me, member_id), pilot)


def require_ocr_access(
    db: Session, me: Resident, member_id: int | None, scope: tuple[int, str, datetime] | None = None
) -> tuple[int, str, datetime]:
    household_scope = scope[:2] if scope else (me.house_id, household.group_of(me))
    current = db.get(Resident, me.id, populate_existing=True)
    if current is None or not current.activated or (current.house_id, household.group_of(current)) != household_scope:
        raise HTTPException(401, "住户身份已变更，请重新登录")
    family_care.require_pilot_access(db, current)
    member = _member(db, current, member_id)
    consent = _active_consents(db, _scope(current)).get(member.id)
    if consent is None or (scope and consent.agreed_at != scope[2]):
        raise HTTPException(403, "请由本人先阅读并勾选健康信息单独同意书")
    verified = (*household_scope, consent.agreed_at)
    # 不在上传或等待本地算力时占用数据库连接，下一次检查从数据库读取最新权限。
    db.rollback()
    return verified


def agree(db: Session, me: Resident, member_id: int | None, version: int) -> dict:
    pilot = family_care.require_pilot_access(db, me, writing=True)
    me = _lock_household(db, me)
    _require_self(me, _member(db, me, member_id))
    if version != rules.CONSENT_VERSION:
        raise HTTPException(409, "同意书已更新，请刷新后重新阅读")
    scope = _scope(me)
    consent = db.scalar(select(VaultHealthConsent).filter_by(**scope, resident_id=me.id))
    if consent is None:
        db.add(VaultHealthConsent(**scope, resident_id=me.id, version=version))
    elif consent.revoked_at is not None or consent.version != version:
        consent.version = version
        consent.agreed_at = utcnow()
        consent.revoked_at = None
    db.flush()
    return _view(db, me, me, pilot)


def save(db: Session, me: Resident, member_id: int | None, payload: dict) -> dict:
    from .vault_emergency import disable_auto_grants

    pilot = family_care.require_pilot_access(db, me, writing=True)
    me = _lock_household(db, me)
    member = _member(db, me, member_id)
    scope = _scope(me)
    if member.id not in _active_consents(db, scope):
        raise HTTPException(403, "请由本人先阅读并勾选健康信息单独同意书")
    capsule = _capsule(db, scope, member.id)
    salt = _salt(db, scope)
    existing = decrypt_capsule(salt, capsule) if capsule else {}
    if member.id != me.id:
        for field in ("allow_auto_break_glass", "include_active_medications"):
            if payload[field] != existing.get(field, False):
                raise HTTPException(403, "应急调阅与用药共享设置须由本人修改")
    if salt is None:
        salt = VaultKeySalt(**scope)
        db.add(salt)
        db.flush()
    if capsule is None:
        capsule = VaultCapsule(**scope, resident_id=member.id)
        db.add(capsule)
    capsule.payload_ciphertext, capsule.payload_nonce = encrypt_capsule(salt, member.id, payload)
    capsule.key_version = salt.key_version
    capsule.source = payload["source"]
    capsule.confirmed_at = capsule.updated_at = utcnow()
    if existing.get("allow_auto_break_glass") and not payload["allow_auto_break_glass"]:
        disable_auto_grants(db, capsule.id, capsule.updated_at)
    db.flush()
    return _view(db, me, member, pilot)


def revoke(db: Session, me: Resident, member_id: int | None) -> None:
    from .vault_emergency import remove_capsule_tokens

    # 试点关闭或密钥不可用也允许本人删除密文。
    me = _lock_household(db, me)
    _require_self(me, _member(db, me, member_id))
    scope = _scope(me)
    consent = db.scalar(select(VaultHealthConsent).filter_by(**scope, resident_id=me.id))
    if consent is not None and consent.revoked_at is None:
        consent.revoked_at = utcnow()
    capsule = _capsule(db, scope, me.id)
    if capsule is not None:
        remove_capsule_tokens(db, capsule.id)
        db.delete(capsule)
