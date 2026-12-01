"""由已核验居民发起、指定手机号接受的家人授权。"""

from datetime import datetime

from sqlalchemy import ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base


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
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    inviter_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"))
    inviter_phone: Mapped[str] = mapped_column(String(20))
    inviter_house: Mapped[int]
    invitee_phone: Mapped[str] = mapped_column(String(20))
    member_id: Mapped[int | None] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"), index=True)
    member_house: Mapped[int | None]
    share_checkin: Mapped[bool]
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]
