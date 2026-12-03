"""住户组证件箱与私有原件的加密读写。"""

from datetime import datetime, timedelta
from io import BytesIO
from json import dumps, loads
from secrets import token_bytes
from uuid import uuid4

from botocore.exceptions import BotoCoreError, ClientError
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.vault import VaultDocument
from ..rules import vault as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..storage.kinds import HEAD_BYTES, sniff
from ..timeutil import iso
from . import family_care, jobs, vault, vault_passcode

BUCKET = BUCKETS["vault"]
PENDING, READY, DELETING = "pending", "ready", "deleting"
CHUNK_BYTES = 64 * 1024
TAG_BYTES = 16
STORAGE_ERRORS = (BotoCoreError, ClientError)


def _key(row: VaultDocument) -> str:
    return f"documents/{row.id}.bin"


def _aad(row: VaultDocument, part: str) -> bytes:
    return f"community/vault/document/v1/{row.house_id}/{row.household}/{row.key_version}/{row.id}/{row.size_bytes}/{part}".encode()


def _document_key(row: VaultDocument, grant: vault_passcode.Access) -> bytes:
    if grant.key is None or grant.version != row.key_version:
        raise HTTPException(503, "证件箱密钥版本不可用")
    return grant.key


def _set_metadata(row: VaultDocument, key: bytes, metadata: dict) -> None:
    row.metadata_nonce = token_bytes(12)
    row.metadata_ciphertext = AESGCM(key).encrypt(
        row.metadata_nonce, dumps(metadata, ensure_ascii=False).encode(), _aad(row, "metadata")
    )


def _metadata(row: VaultDocument, key: bytes) -> dict:
    try:
        return loads(AESGCM(key).decrypt(row.metadata_nonce, row.metadata_ciphertext, _aad(row, "metadata")))
    except (InvalidTag, ValueError) as exc:
        raise HTTPException(503, "证件箱资料校验失败") from exc


def _out(row: VaultDocument, metadata: dict) -> dict:
    return {
        **metadata,
        "id": row.id,
        "size_bytes": row.size_bytes,
        "created_at": iso(row.created_at),
        "key_version": row.key_version,
    }


def _find(db: Session, scope: dict, item_id: str, *statuses: str) -> VaultDocument:
    row = db.scalar(select(VaultDocument).filter_by(id=item_id, **scope).where(VaultDocument.status.in_(statuses)))
    if row is None:
        raise HTTPException(404, "没有找到这份证件")
    return row


def _usage(db: Session, scope: dict, version: int) -> int:
    # 待上传和待删除的对象同样预留配额，直到本次写入完成或清理成功。
    return db.scalar(
        select(func.coalesce(func.sum(VaultDocument.size_bytes), 0)).filter_by(key_version=version, **scope)
    )


def upload_scope(db: Session, me: Resident, token: str) -> dict:
    family_care.require_pilot_access(db, me)
    scope = vault._scope(me)
    vault_passcode.access(db, me, token)
    db.rollback()
    return scope


def overview(db: Session, me: Resident, token: str) -> dict:
    pilot = family_care.require_pilot_access(db, me)
    scope = vault._scope(me)
    grant = vault_passcode.access(db, me, token, allow_locked=True)
    counts = dict.fromkeys(rules.DOCUMENT_CATEGORIES, 0)
    items = []
    if grant.unlocked:
        rows = db.scalars(
            select(VaultDocument).filter_by(status=READY, **scope).order_by(VaultDocument.created_at.desc())
        )
        for row in rows:
            item = _out(row, _metadata(row, _document_key(row, grant)))
            counts[item["category"]] += 1
            items.append(item)
    return {
        **pilot,
        "passcode_available": vault_passcode.owner(me),
        "passcode_enabled": grant.enabled,
        "unlocked": grant.unlocked,
        "locked_until": iso(grant.locked_until),
        "unlocked_until": iso(grant.expires_at),
        "remaining_lock_seconds": vault_passcode.remaining_seconds(grant.locked_until),
        "key_version": grant.version,
        "quota_bytes": rules.DOCUMENT_QUOTA_BYTES,
        "used_bytes": _usage(db, scope, grant.version) if grant.unlocked else 0,
        "category_counts": counts,
        "items": items,
    }


def create(db: Session, me: Resident, scope: dict, metadata: dict, content: bytes, token: str) -> dict:
    if not content:
        raise HTTPException(400, "文件是空的")
    if len(content) > BUCKET.max_bytes:
        raise HTTPException(413, f"单个证件不能超过 {BUCKET.max_mb} MB")
    mime = sniff(content[:HEAD_BYTES])
    if mime not in BUCKET.kinds or metadata["content_type"] != mime:
        raise HTTPException(415, "请选择内容与文件类型一致的 JPEG、PNG、WebP 或 PDF")

    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    if vault._scope(me) != scope:
        raise HTTPException(401, "住户身份已变更，请重新登录")
    grant = vault_passcode.access(db, me, token, create_salt=True)
    if _usage(db, scope, grant.version) + len(content) > rules.DOCUMENT_QUOTA_BYTES:
        raise HTTPException(409, "机密证件箱空间不足")
    row = VaultDocument(
        id=uuid4().hex,
        **scope,
        key_version=grant.version,
        size_bytes=len(content),
        content_nonce=token_bytes(12),
        status=PENDING,
    )
    _set_metadata(row, _document_key(row, grant), metadata)
    item_id = row.id
    db.add(row)
    db.commit()

    # 先持久化写入意图。若对象写入后提交失败，后台仍能按这条记录清理密文。
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    if vault._scope(me) != scope:
        raise HTTPException(401, "住户身份已变更，请重新登录")
    row = _find(db, scope, item_id, PENDING)
    key = _document_key(row, vault_passcode.access(db, me, token))
    encrypted = AESGCM(key).encrypt(row.content_nonce, content, _aad(row, "content"))
    try:
        storage.put_bytes(BUCKET, _key(row), encrypted, "application/octet-stream")
    except STORAGE_ERRORS as exc:
        raise HTTPException(503, "证件存储暂时不可用，请稍后重试") from exc
    row.status = READY
    result = _out(row, metadata)
    db.commit()
    return result


def detail(db: Session, me: Resident, item_id: str, token: str) -> dict:
    family_care.require_pilot_access(db, me)
    grant = vault_passcode.access(db, me, token)
    row = _find(db, vault._scope(me), item_id, READY)
    return _out(row, _metadata(row, _document_key(row, grant)))


def edit(db: Session, me: Resident, item_id: str, changes: dict, token: str) -> dict:
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    grant = vault_passcode.access(db, me, token)
    row = _find(db, vault._scope(me), item_id, READY)
    key = _document_key(row, grant)
    metadata = {**_metadata(row, key), **changes}
    _set_metadata(row, key, metadata)
    result = _out(row, metadata)
    db.commit()
    return result


def open_content(db: Session, me: Resident, item_id: str, token: str) -> tuple[dict, BytesIO]:
    family_care.require_pilot_access(db, me)
    scope = vault._scope(me)
    grant = vault_passcode.access(db, me, token)
    row = _find(db, scope, item_id, READY)
    key = _document_key(row, grant)
    item = _out(row, _metadata(row, key))
    decryptor = Cipher(algorithms.AES(key), modes.GCM(row.content_nonce)).decryptor()
    decryptor.authenticate_additional_data(_aad(row, "content"))
    size, object_key = row.size_bytes, _key(row)
    resident_id = me.id
    db.rollback()
    stream = BytesIO()
    try:
        with storage.open_object(BUCKET, object_key) as (body, stored_bytes):
            if not 0 < size <= BUCKET.max_bytes or stored_bytes != size + TAG_BYTES:
                raise ValueError("证件密文长度无效")
            remaining = size
            while remaining:
                chunk = body.read(min(remaining, CHUNK_BYTES))
                if not chunk:
                    raise ValueError("证件密文不完整")
                stream.write(decryptor.update(chunk))
                remaining -= len(chunk)
            stream.write(decryptor.finalize_with_tag(body.read(TAG_BYTES)))
    except (*STORAGE_ERRORS, InvalidTag, OSError, ValueError) as exc:
        stream.close()
        raise HTTPException(503, "证件无法读取或完整性校验失败") from exc
    # 对象读取期间可能锁箱、换密钥或撤回住户绑定。发送明文之前再检查。
    try:
        current = db.scalar(select(Resident).filter_by(id=resident_id).execution_options(populate_existing=True))
        if not current or not current.activated or vault._scope(current) != scope:
            raise HTTPException(401, "住户身份已变更，请重新登录")
        family_care.require_pilot_access(db, current)
        new_grant = vault_passcode.access(db, current, token)
        if new_grant.version != grant.version:
            raise HTTPException(404, "没有找到这份证件")
        _find(db, scope, item_id, READY)
    except HTTPException:
        stream.close()
        raise
    db.rollback()
    # GCM 完整性通过后才允许响应写出任何明文，缓冲最多一份证件且不落盘。
    stream.seek(0)
    return item, stream


def _delete(db: Session, row: VaultDocument) -> None:
    try:
        storage.delete(BUCKET, _key(row))
    except STORAGE_ERRORS as exc:
        raise HTTPException(503, "证件存储暂时不可用，删除稍后重试") from exc
    db.delete(row)
    db.commit()


def remove(db: Session, me: Resident, item_id: str, token: str) -> None:
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    scope = vault._scope(me)
    grant = vault_passcode.access(db, me, token)
    row = _find(db, scope, item_id, READY, DELETING)
    if row.key_version != grant.version:
        raise HTTPException(404, "没有找到这份证件")
    row.status = DELETING
    db.commit()

    # 先隐藏，再删除对象；失败或进程退出时由后台重试。
    vault.lock_house(db, scope["house_id"])
    row = db.scalar(select(VaultDocument).filter_by(id=item_id, status=DELETING, **scope))
    if row:
        _delete(db, row)


@jobs.every("vault.documents_cleanup", minutes=5)
def cleanup(db: Session, now: datetime) -> int:
    """重试证件箱删除，清理中断上传留下的密文。"""
    expired = VaultDocument.created_at <= now - timedelta(hours=1)
    removable = or_(VaultDocument.status == DELETING, (VaultDocument.status == PENDING) & expired)
    candidates = db.execute(
        select(VaultDocument.id, VaultDocument.house_id).where(removable).order_by(VaultDocument.created_at).limit(25)
    ).all()
    count = 0
    for item_id, house_id in candidates:
        vault.lock_house(db, house_id)
        row = db.scalar(select(VaultDocument).where(VaultDocument.id == item_id, removable))
        if row:
            _delete(db, row)
            count += 1
        else:
            db.rollback()
    return count
