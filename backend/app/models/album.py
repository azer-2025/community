"""AI 相册（A，D-101）：一个住户组一本相册（同户成员见 services/household.py），照片、人物、场景标签。

人物：户主开启人物识别后（A3-31），每张照片里的人脸存一行 AlbumFace（特征只存在这里），聚成 AlbumPerson；
场景标签（A3-33）每张照片最多几行 AlbumPhotoTag。照片识别做没做过记在照片上，后台按这个补做。
"""

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, LargeBinary, String, UniqueConstraint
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
    # 人物识别（A3-31）：户主同意开启的时间、谁、同意的版本；关闭时三项清空、人脸数据全删
    face_on_at: Mapped[datetime | None] = mapped_column(DateTime)
    face_by: Mapped[int | None] = mapped_column(Integer)
    face_version: Mapped[int | None] = mapped_column(Integer)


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
    faces_at: Mapped[datetime | None] = mapped_column(DateTime)  # 人脸识别过的时间；关闭人物识别时清空
    tags_at: Mapped[datetime | None] = mapped_column(DateTime)  # 打过场景标签的时间（打不出也算打过）
    tags_error: Mapped[str] = mapped_column(String(300), default="")  # 看图模型调用失败的原因，不再自动重试


class AlbumPerson(Base):
    """人物：人脸聚类出来的一个人（A3-31）。名字空着就是还没命名；resident_id 是成员标了「这是我」（A3-35）。"""

    __tablename__ = "album_person"
    id: Mapped[int] = mapped_column(primary_key=True)
    album_id: Mapped[int] = mapped_column(ForeignKey("album.id"), index=True)
    name: Mapped[str] = mapped_column(String(40), default="")
    cover_photo_id: Mapped[int | None] = mapped_column(ForeignKey("album_photo.id"))
    resident_id: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class AlbumFace(Base):
    """照片里的一张脸：位置、特征、归给了哪个人物。not_person_id 是居民说过「这张不是 TA」的人物，不再自动归回去。"""

    __tablename__ = "album_face"
    id: Mapped[int] = mapped_column(primary_key=True)
    album_id: Mapped[int] = mapped_column(ForeignKey("album.id"), index=True)
    photo_id: Mapped[int] = mapped_column(ForeignKey("album_photo.id"), index=True)
    person_id: Mapped[int | None] = mapped_column(ForeignKey("album_person.id"), index=True)
    not_person_id: Mapped[int | None] = mapped_column(Integer)
    # 在转正后的照片上的位置，按宽高归一到 0～1：做人物头像时按它裁
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    w: Mapped[float] = mapped_column(Float)
    h: Mapped[float] = mapped_column(Float)
    score: Mapped[float] = mapped_column(Float)
    embedding: Mapped[bytes] = mapped_column(LargeBinary)  # 512 个 float32，已归一


class AlbumPhotoTag(Base):
    """场景标签（A3-33）：旅行、聚餐、生日、宠物……"""

    __tablename__ = "album_photo_tag"
    photo_id: Mapped[int] = mapped_column(ForeignKey("album_photo.id"), primary_key=True)
    tag: Mapped[str] = mapped_column(String(20), primary_key=True, index=True)
