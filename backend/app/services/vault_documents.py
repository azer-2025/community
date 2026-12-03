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
from ..models.vault import VaultDocument, VaultKeySalt
from ..rules import vault as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..storage.kinds import HEAD_BYTES, sniff
from ..timeutil import iso
from . import family_care, jobs, vault

BUCKET = BUCKETS["vault"]
PENDING, READY, DELETING = "pending", "ready", "deleting"
CHUNK_BYTES = 64 * 1024
TAG_BYTES = 16
STORAGE_ERRORS = (BotoCoreError, ClientError)


def _key(row: VaultDocument) -> str:
    return f"documents/{row.id}.bin"


def _aad(row: VaultDocument, part: str) -> bytes:
    return f"community/vault/document/v1/{row.house_id}/{row.household}/{row.key_version}/{row.id}/{row.size_bytes}/{part}".encode()


def _cipher(db: Session, row: VaultDocument) -> bytes:
    salt = vault._salt(db, {"house_id": row.house_id, "household": row.household})
    if salt is None or salt.key_version != row.key_version:
        raise HTTPException(503, "证件箱密钥版本不可用")
    return vault.household_key(salt, purpose="document")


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


def _usage(db: Session, scope: dict) -> int:
    # 待上传和待删除的对象同样预留配额，直到本次写入完成或清理成功。
    return db.scalar(select(func.coalesce(func.sum(VaultDocument.size_bytes), 0)).filter_by(**scope))


def upload_scope(db: Session, me: Resident) -> dict:
    family_care.require_pilot_access(db, me)
    scope = vault._scope(me)
    db.rollback()
    return scope


def overview(db: Session, me: Resident) -> dict:
    pilot = family_care.require_pilot_access(db, me)
    scope = vault._scope(me)
    salt = vault._salt(db, scope)
    rows = db.scalars(select(VaultDocument).filter_by(status=READY, **scope).order_by(VaultDocument.created_at.desc()))
    counts = dict.fromkeys(rules.DOCUMENT_CATEGORIES, 0)
    items = []
    key = None
    for row in rows:
        if salt is None or salt.key_version != row.key_version:
            raise HTTPException(503, "证件箱密钥版本不可用")
        if key is None:
            key = vault.household_key(salt, purpose="document")
        item = _out(row, _metadata(row, key))
        counts[item["category"]] += 1
        items.append(item)
    return {
        **pilot,
        "passcode_available": False,
        "passcode_enabled": False,
        "unlocked": True,
        "key_version": salt.key_version if salt else 1,
        "quota_bytes": rules.DOCUMENT_QUOTA_BYTES,
        "used_bytes": _usage(db, scope),
        "category_counts": counts,
        "items": items,
    }


def create(db: Session, me: Resident, scope: dict, metadata: dict, content: bytes) -> dict:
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
    if _usage(db, scope) + len(content) > rules.DOCUMENT_QUOTA_BYTES:
        raise HTTPException(409, "机密证件箱空间不足")
    salt = vault._salt(db, scope)
    if salt is None:
        salt = VaultKeySalt(**scope)
        db.add(salt)
        db.flush()
    row = VaultDocument(
        id=uuid4().hex,
        **scope,
        key_version=salt.key_version,
        size_bytes=len(content),
        content_nonce=token_bytes(12),
        status=PENDING,
    )
    key = vault.household_key(salt, purpose="document")
    _set_metadata(row, key, metadata)
    item_id = row.id
    db.add(row)
    db.commit()

    # 先持久化写入意图。若对象写入后提交失败，后台仍能按这条记录清理密文。
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    if vault._scope(me) != scope:
        raise HTTPException(401, "住户身份已变更，请重新登录")
    row = _find(db, scope, item_id, PENDING)
    key = _cipher(db, row)
    encrypted = AESGCM(key).encrypt(row.content_nonce, content, _aad(row, "content"))
    try:
        storage.put_bytes(BUCKET, _key(row), encrypted, "application/octet-stream")
    except STORAGE_ERRORS as exc:
        raise HTTPException(503, "证件存储暂时不可用，请稍后重试") from exc
    row.status = READY
    result = _out(row, metadata)
    db.commit()
    return result


def detail(db: Session, me: Resident, item_id: str) -> dict:
    family_care.require_pilot_access(db, me)
    row = _find(db, vault._scope(me), item_id, READY)
    return _out(row, _metadata(row, _cipher(db, row)))


def edit(db: Session, me: Resident, item_id: str, changes: dict) -> dict:
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    row = _find(db, vault._scope(me), item_id, READY)
    key = _cipher(db, row)
    metadata = {**_metadata(row, key), **changes}
    _set_metadata(row, key, metadata)
    result = _out(row, metadata)
    db.commit()
    return result


def open_content(db: Session, me: Resident, item_id: str) -> tuple[dict, BytesIO]:
    family_care.require_pilot_access(db, me)
    row = _find(db, vault._scope(me), item_id, READY)
    key = _cipher(db, row)
    item = _out(row, _metadata(row, key))
    decryptor = Cipher(algorithms.AES(key), modes.GCM(row.content_nonce)).decryptor()
    decryptor.authenticate_additional_data(_aad(row, "content"))
    size, object_key = row.size_bytes, _key(row)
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


def remove(db: Session, me: Resident, item_id: str) -> None:
    family_care.require_pilot_access(db, me, writing=True)
    me = vault._lock_household(db, me)
    scope = vault._scope(me)
    row = _find(db, scope, item_id, READY, DELETING)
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
