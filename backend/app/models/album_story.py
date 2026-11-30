from datetime import datetime

from sqlalchemy import DateTime, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class AlbumStory(Base):
    __tablename__ = "album_story"
    __table_args__ = (UniqueConstraint("collection_id", "photo_id", "resident_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    collection_id: Mapped[int] = mapped_column(index=True)
    photo_id: Mapped[int] = mapped_column(index=True)
    resident_id: Mapped[int] = mapped_column()
    narrator: Mapped[str] = mapped_column(String(40))
    audio_key: Mapped[str] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text, default="")
    confirmed: Mapped[bool] = mapped_column(default=False)
    allow_publish: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
