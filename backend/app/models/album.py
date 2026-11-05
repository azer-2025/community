"""AI 相册（A，D-101）：一个住户组一本相册（同户成员见 services/household.py），照片、人物、场景标签。

人物（A3-31 人脸聚类、A3-32 命名合并）和场景标签（A3-33）的表这里先建好，W3 往里写。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class Album(Base):
    """一本相册 = 一套房的一个住户组（owner 业主组 / tenant 租户组）。组里第一次有人打开相册时建。"""

    __tablename__ = "album"
    __table_args__ = (UniqueConstraint("house_id", "household"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    household: Mapped[str] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AlbumPhoto(Base):
    """一张照片：原图是对象存储里一个确认过的文件，缩略图由中台生成另存在同一个桶里。"""

    __tablename__ = "album_photo"
    # 时间线按 (相册, 排序时间, id) 倒序翻页（A2-33）
    __table_args__ = (Index("ix_album_photo_timeline", "album_id", "sort_at", "id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    album_id: Mapped[int] = mapped_column(ForeignKey("album.id"))
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"), unique=True)
    thumb_key: Mapped[str] = mapped_column(String(200))
    thumb_size: Mapped[int] = mapped_column(Integer)
    size: Mapped[int] = mapped_column(Integer)  # 原图字节数；家庭空间 = 原图 + 缩略图
    width: Mapped[int] = mapped_column(Integer)  # 按 EXIF 方向转正后的宽高
    height: Mapped[int] = mapped_column(Integer)
    # 拍摄时间（EXIF，按北京时间读出后转成 UTC 存）；照片里没有就是空，按上传时间排
    taken_at: Mapped[datetime | None] = mapped_column(DateTime)
    sort_at: Mapped[datetime] = mapped_column(DateTime)  # 有拍摄时间用拍摄时间，没有用上传时间
    # 上传人：不设外键，居民从台账移除后照片留在相册里（D-109），姓名按上传时记
    uploader_id: Mapped[int] = mapped_column(Integer, index=True)
    uploader_name: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AlbumPerson(Base):
    """人物：人脸聚类出来的一个人（A3-31）。名字空着就是还没命名。"""

    __tablename__ = "album_person"
    id: Mapped[int] = mapped_column(primary_key=True)
    album_id: Mapped[int] = mapped_column(ForeignKey("album.id"), index=True)
    name: Mapped[str] = mapped_column(String(40), default="")
    cover_photo_id: Mapped[int | None] = mapped_column(ForeignKey("album_photo.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AlbumPhotoPerson(Base):
    """照片里有谁。"""

    __tablename__ = "album_photo_person"
    photo_id: Mapped[int] = mapped_column(ForeignKey("album_photo.id"), primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("album_person.id"), primary_key=True, index=True)


class AlbumPhotoTag(Base):
    """场景标签（A3-33）：旅行、聚餐、生日、宠物……"""

    __tablename__ = "album_photo_tag"
    photo_id: Mapped[int] = mapped_column(ForeignKey("album_photo.id"), primary_key=True)
    tag: Mapped[str] = mapped_column(String(20), primary_key=True, index=True)
