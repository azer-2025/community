"""接单赚钱（D-124、D-140、D-144、D-149，docs/rules/opc.md）：手艺人主页（照片、从业年限、服务范围）、审核与推荐置顶，技能培训的课和报名。

- 代码里的域名、表名还叫 opc / opc_studio（D-124 起的名字）；居民看到的是「接单赚钱」「手艺人」。
- 需求不另建表，就是邻里社区的需求帖（community_post，kind=help）；手艺人「帮过几次」= 他被选中、已解决的需求条数，现算不存。
- D-140 去掉了共享空间预约、活动报名（迁移 0055 删了 opc_space、opc_booking、opc_event、opc_signup）。
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class OpcStudio(Base):
    """手艺人主页。一位居民一个；改了主页回到审核中（rules.STUDIO_FLOW）。"""

    __tablename__ = "opc_studio"
    source_talent: Mapped[int | None] = mapped_column(Integer)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    name: Mapped[str] = mapped_column(String(16))  # 招牌名
    field: Mapped[str] = mapped_column(String(10), index=True)  # rules.FIELDS
    intro: Mapped[str] = mapped_column(Text, default="")
    available: Mapped[str] = mapped_column(String(30), default="")  # 有空的时间，如「周末全天、工作日晚上」
    # 会做的活：[{"name": "修空调", "price": "上门 50 元"}]，最多 rules.SERVICES_MAX 项
    services: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    years: Mapped[int | None] = mapped_column(Integer)  # 从业年限，可不填（D-149）
    scopes: Mapped[list] = mapped_column(JSON, default=list)  # 服务范围：rules.SCOPES 的键，可多选（D-149）
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)  # rules.STUDIO_STATUS
    reject_reason: Mapped[str] = mapped_column(String(100), default="")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime)  # 第一次上线的时间，「上线 N 天」用
    # 推荐置顶：社区运营在后台开（rules.PINNED_MAX）；空 = 没推荐。推荐的按开的先后排在最前
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    owner: Mapped[Resident] = relationship()


class OpcPhoto(Base):
    """手艺人主页的照片（D-149）：本人照片、作品、资质证书（rules.PHOTO_KINDS）。

    居民先传照片（studio_id 空，算草稿），提交主页时带上要用的照片编号挂到主页上、按顺序排好；没带上的删掉。
    证书照片只给本人和社区运营看。大图、缩略图在 hys-opc 桶里（services/photos.py 压好的）。
    """

    __tablename__ = "opc_photo"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 谁传的
    studio_id: Mapped[int | None] = mapped_column(ForeignKey("opc_studio.id"), index=True)  # 提交主页前是空
    kind: Mapped[str] = mapped_column(String(8))  # rules.PHOTO_KINDS
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))  # 大图
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class OpcCourse(Base):
    """技能培训的一门课（D-144）：社区运营排，居民报名，学费开课当天现场交（price_fen 为 0 是免费课）。"""

    __tablename__ = "opc_course"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(40))
    field: Mapped[str] = mapped_column(String(10))  # rules.FIELDS：学完能接哪一类活
    intro: Mapped[str] = mapped_column(Text, default="")
    teacher: Mapped[str] = mapped_column(String(20))  # 老师怎么称呼
    teacher_intro: Mapped[str] = mapped_column(String(60), default="")  # 一句话：做这行多少年、带过多少人
    lessons: Mapped[list] = mapped_column(JSON, default=list)  # 每节课讲什么，按顺序
    price_fen: Mapped[int] = mapped_column(Integer, default=0)
    seats: Mapped[int] = mapped_column(Integer)  # 名额
    mode: Mapped[str] = mapped_column(String(10))  # rules.COURSE_MODES
    place: Mapped[str] = mapped_column(String(60), default="")  # 线下在哪上；线上是「手机上看直播」
    starts_at: Mapped[datetime] = mapped_column(DateTime, index=True)  # 第一节课开始的时间
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class OpcEnroll(Base):
    """居民报名一门课；取消了记 cancelled_at，再报就清掉（一人一门课一行）。"""

    __tablename__ = "opc_enroll"
    __table_args__ = (UniqueConstraint("course_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("opc_course.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
