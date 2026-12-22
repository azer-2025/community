"""社区治理（A，D-147，docs/rules/gov.md）：随手拍报事、公告置顶、政策问答记录、志愿服务。

- 报事（gov_report）：公共区域的问题，一句话 + 照片 + 位置（几栋附近 / 常用地点 + 一句地点说明）+ 分类。
  building 记的是报事人住几栋（「大家报的」只显示这个），near 是问题在哪栋附近或哪个常用地点。
  进度每一步记一行 gov_report_event；照片（报事时的、办结时的）存 hys-gov，一张一行 gov_report_photo，办结照片挂 event。
- 我也遇到了（gov_report_metoo）：一人一条一次，metoo_count 是冗余的计数。
- 公告置顶（gov_notice_pin）：公告本身在「通知与活动」（B，notice 表），社区治理只记哪几条置顶，不改那张表。
- 政策问答（gov_policy_question）：问了什么、AI 怎么答（没答上来的 answer 为空、ai_error 写原因）、列了哪几条政策。
- 志愿活动（gov_volunteer）和报名（gov_volunteer_signup）：取消报名记 cancelled_at，工作人员标「没到」记 absent。
"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class GovReport(Base):
    __tablename__ = "gov_report"
    assignee_id: Mapped[int | None] = mapped_column(Integer)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    building: Mapped[str] = mapped_column(String(20))  # 报事人住几栋（报事时的快照）
    near: Mapped[str] = mapped_column(String(20))  # 问题在哪：「3栋」或常用地点「中心花园」
    place: Mapped[str] = mapped_column(String(30), default="")  # 一句地点说明：「东侧路口」
    category: Mapped[str] = mapped_column(String(20))  # rules.CATEGORIES
    category_by: Mapped[str] = mapped_column(String(10), default="resident")  # ai：用了 AI 判断的；resident：自己选的
    text: Mapped[str] = mapped_column(Text)
    public: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[str] = mapped_column(String(12), default="submitted", index=True)  # rules.STATUSES
    metoo_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)


class GovReportEvent(Base):
    __tablename__ = "gov_report_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    report_id: Mapped[int] = mapped_column(ForeignKey("gov_report.id"), index=True)
    status: Mapped[str] = mapped_column(String(12))  # 这一步之后的状态
    note: Mapped[str] = mapped_column(String(200), default="")
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))  # 居民提交的那一步为空
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GovReportPhoto(Base):
    __tablename__ = "gov_report_photo"
    id: Mapped[int] = mapped_column(primary_key=True)
    report_id: Mapped[int] = mapped_column(ForeignKey("gov_report.id"), index=True)
    event_id: Mapped[int | None] = mapped_column(ForeignKey("gov_report_event.id"))  # 办结照片挂在办结那一步
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    thumb_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))
    sort: Mapped[int] = mapped_column(Integer, default=0)


class GovReportMetoo(Base):
    __tablename__ = "gov_report_metoo"
    __table_args__ = (UniqueConstraint("report_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    report_id: Mapped[int] = mapped_column(ForeignKey("gov_report.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GovNoticePin(Base):
    __tablename__ = "gov_notice_pin"
    id: Mapped[int] = mapped_column(primary_key=True)
    notice_id: Mapped[int] = mapped_column(ForeignKey("notice.id"), unique=True)
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    pinned_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GovPolicyQuestion(Base):
    __tablename__ = "gov_policy_question"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text, default="")
    ai_error: Mapped[str] = mapped_column(String(100), default="")
    codes: Mapped[list] = mapped_column(JSON, default=list)  # 列出的政策编号
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GovVolunteer(Base):
    __tablename__ = "gov_volunteer"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(10))  # rules.VOLUNTEER_KINDS
    intro: Mapped[str] = mapped_column(Text, default="")
    place: Mapped[str] = mapped_column(String(60))
    start_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    end_at: Mapped[datetime] = mapped_column(DateTime)
    need: Mapped[int] = mapped_column(Integer)  # 要几人
    hours: Mapped[float] = mapped_column(Float)  # 能记几小时志愿时长
    organizer: Mapped[str] = mapped_column(String(30), default="")
    contact: Mapped[str] = mapped_column(String(30), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)


class GovVolunteerSignup(Base):
    __tablename__ = "gov_volunteer_signup"
    __table_args__ = (UniqueConstraint("volunteer_id", "resident_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    volunteer_id: Mapped[int] = mapped_column(ForeignKey("gov_volunteer.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    absent: Mapped[bool] = mapped_column(Boolean, default=False)
