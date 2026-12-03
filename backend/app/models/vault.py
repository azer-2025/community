"""家庭私档与急救卡的核心持久化结构（BE-19）。

敏感字段只以加密载荷形式保存。密钥盐按住户组隔离，健康信息同意和
应急调阅令牌单独建表，后续服务可以在不改表结构的情况下实现撤权、
密钥轮换和限时失效。
"""

from datetime import datetime
from secrets import token_bytes

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Integer, LargeBinary, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class VaultKeySalt(Base):
    """每套房屋住户组一份密钥盐，key_version 用于密钥轮换。"""

    __tablename__ = "vault_key_salt"
    __table_args__ = (UniqueConstraint("house_id", "household", name="uq_vault_key_salt_scope"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"), index=True)
    household: Mapped[str] = mapped_column(String(10))
    salt: Mapped[bytes] = mapped_column(LargeBinary(32), default=lambda: token_bytes(32))
    key_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime)


class VaultCapsule(Base):
    """一位住户成员的急救卡密文及其版本元数据。"""

    __tablename__ = "vault_capsule"
    __table_args__ = (
        UniqueConstraint("house_id", "household", "resident_id", name="uq_vault_capsule_member"),
        Index("ix_vault_capsule_scope", "house_id", "household"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    household: Mapped[str] = mapped_column(String(10))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    payload_ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    payload_nonce: Mapped[bytes] = mapped_column(LargeBinary(12))
    key_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    source: Mapped[str] = mapped_column(String(20), default="manual", server_default="manual")
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class VaultHealthConsent(Base):
    """急救卡健康信息单独同意；撤回时保留版本记录但清空密文。"""

    __tablename__ = "vault_health_consent"
    __table_args__ = (UniqueConstraint("house_id", "household", "resident_id", name="uq_vault_health_consent_member"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    household: Mapped[str] = mapped_column(String(10))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    agreed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)


class VaultDocument(Base):
    """证件箱元数据密文，原件密文在专用 RustFS 桶。"""

    __tablename__ = "vault_document"
    __table_args__ = (
        Index("ix_vault_document_scope", "house_id", "household", "status"),
        Index("ix_vault_document_cleanup", "status", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    household: Mapped[str] = mapped_column(String(10))
    key_version: Mapped[int]
    size_bytes: Mapped[int]
    metadata_ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    metadata_nonce: Mapped[bytes] = mapped_column(LargeBinary(12))
    content_nonce: Mapped[bytes] = mapped_column(LargeBinary(12))
    status: Mapped[str] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class VaultBoxLock(Base):
    """每个住户组独立包裹证件密钥，失败次数在所有设备之间共享。"""

    __tablename__ = "vault_box_lock"
    __table_args__ = (UniqueConstraint("house_id", "household", name="uq_vault_box_lock_scope"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    household: Mapped[str] = mapped_column(String(10))
    key_version: Mapped[int]
    wrapped_key: Mapped[bytes] = mapped_column(LargeBinary(48))
    wrap_nonce: Mapped[bytes] = mapped_column(LargeBinary(12))
    passcode_salt: Mapped[bytes | None] = mapped_column(LargeBinary(32))
    failed_attempts: Mapped[int] = mapped_column(default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime)


class VaultBoxUnlock(Base):
    __tablename__ = "vault_box_unlock"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    box_id: Mapped[int] = mapped_column(ForeignKey("vault_box_lock.id", ondelete="CASCADE"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    key_nonce: Mapped[bytes] = mapped_column(LargeBinary(12))
    wrapped_key: Mapped[bytes] = mapped_column(LargeBinary(48))


class VaultEmergencyToken(Base):
    """急救卡限时调阅令牌；只保存令牌哈希，不保存可直接使用的明文令牌。"""

    __tablename__ = "vault_emergency_token"
    __table_args__ = (
        Index("ix_vault_emergency_token_alert", "alert_id"),
        Index("ix_vault_emergency_token_expires", "expires_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True)
    token_nonce: Mapped[str | None] = mapped_column(String(64))
    capsule_id: Mapped[int] = mapped_column(ForeignKey("vault_capsule.id", ondelete="CASCADE"))
    alert_id: Mapped[int] = mapped_column(ForeignKey("alert.id", ondelete="CASCADE"))
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id", ondelete="CASCADE"))
    household: Mapped[str] = mapped_column(String(10))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    issued_by_id: Mapped[int | None] = mapped_column(Integer)
    family_binding: Mapped[str | None] = mapped_column(String(64))
    issued_by_role: Mapped[str] = mapped_column(String(20), default="", server_default="")
    channel: Mapped[str] = mapped_column(String(20), default="", server_default="")
    approved_fields: Mapped[list[str]] = mapped_column(JSON, default=list)
    issued_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_reason: Mapped[str] = mapped_column(String(120), default="", server_default="")


class VaultEmergencyReceipt(Base):
    """每个授权、每位实名查看人一条回执。授权删除后仍保留调阅元数据。"""

    __tablename__ = "vault_emergency_receipt"
    __table_args__ = (
        UniqueConstraint("token_id", "staff_id", name="uq_vault_emergency_receipt_viewer"),
        Index("ix_vault_emergency_receipt_resident", "resident_id", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    token_id: Mapped[int | None] = mapped_column(ForeignKey("vault_emergency_token.id", ondelete="SET NULL"))
    alert_id: Mapped[int] = mapped_column(ForeignKey("alert.id", ondelete="CASCADE"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    staff_id: Mapped[int]
    viewer_name: Mapped[str] = mapped_column(String(40))
    channel: Mapped[str] = mapped_column(String(20))
    viewed_at: Mapped[datetime] = mapped_column(DateTime)
    approved_fields: Mapped[list[str]] = mapped_column(JSON)
    destroyed_at: Mapped[datetime | None] = mapped_column(DateTime)
    destroy_reason: Mapped[str] = mapped_column(String(120), default="")
