"""由已核验居民发起、指定手机号接受的家人授权。"""

from datetime import date, datetime

from sqlalchemy import ForeignKey, Index, String, false, text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class FamilyInvitation(Base):
    __tablename__ = "resident_family_invitation"
    __table_args__ = (
        Index(
            "uq_resident_family_open",
            "inviter_id",
            "invitee_phone",
            unique=True,
            sqlite_where=text("revoked_at IS NULL"),
            postgresql_where=text("revoked_at IS NULL"),
        ),
        Index("ix_resident_family_inviter_created", "inviter_phone", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    inviter_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    inviter_phone: Mapped[str] = mapped_column(String(20))
    inviter_house: Mapped[int]
    inviter_group: Mapped[str] = mapped_column(String(10))
    invitee_phone: Mapped[str] = mapped_column(String(20))
    member_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"), index=True)
    member_house: Mapped[int | None]
    member_group: Mapped[str | None] = mapped_column(String(10))
    share_checkin: Mapped[bool]
    allow_checkin_reminder: Mapped[bool] = mapped_column(default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]


class FamilyCheckinReminder(Base):
    __tablename__ = "resident_family_checkin_reminder"

    # 手机号识别同一居民的多套房身份，按独立用途计算摘要，不额外保存手机号明文。
    sender_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    day: Mapped[date] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id", ondelete="CASCADE"), primary_key=True)
    sent_at: Mapped[datetime | None] = mapped_column(index=True)
