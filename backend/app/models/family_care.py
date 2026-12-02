"""家庭守护的分项授权、受限核实工单和居民访问记录。"""

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, false, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..rules import family_care as rules
from ..timeutil import utcnow
from .elders import Elder
from .tickets import Ticket


class CareGrant(Base):
    __tablename__ = "care_grant"

    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id", ondelete="CASCADE"), primary_key=True)
    family_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"), primary_key=True)
    contact_id: Mapped[int]
    invitation_id: Mapped[str | None] = mapped_column(String(32))
    elder_house: Mapped[int]
    elder_group: Mapped[str] = mapped_column(String(10))
    family_house: Mapped[int]
    family_group: Mapped[str] = mapped_column(String(10))
    view_checkin: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    request_visit: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    medication_rate: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    medication_name: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    chronic: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    security: Mapped[bool] = mapped_column(default=rules.GRANT_DEFAULT, server_default=false())
    visit_version: Mapped[int] = mapped_column(default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CarePilot(Base):
    """楼栋的家庭守护与家庭私档准入，本服务实例只管理一个小区。"""

    __tablename__ = "care_pilot"

    building_id: Mapped[int] = mapped_column(ForeignKey("building.id", ondelete="CASCADE"), primary_key=True)
    enabled: Mapped[bool] = mapped_column(default=rules.PILOT_DEFAULT_ENABLED, server_default=false())
    service_hours: Mapped[str] = mapped_column(String(80))
    duty_phone: Mapped[str] = mapped_column(String(24))
    duty_staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"))
    accept_timeout_minutes: Mapped[int] = mapped_column(
        Integer, default=rules.PILOT_ACCEPT_TIMEOUT_MINUTES, server_default=str(rules.PILOT_ACCEPT_TIMEOUT_MINUTES)
    )


class CareDutyShift(Base):
    __tablename__ = "care_duty_shift"
    __table_args__ = (
        CheckConstraint("ends_at > starts_at", name="ck_care_duty_shift_positive_duration"),
        Index("ix_care_duty_shift_building_start", "building_id", "starts_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    building_id: Mapped[int] = mapped_column(ForeignKey("building.id", ondelete="CASCADE"))
    starts_at: Mapped[datetime] = mapped_column(DateTime)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    primary_staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"))
    substitute_staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    accept_timeout_minutes: Mapped[int] = mapped_column(
        Integer, default=rules.PILOT_ACCEPT_TIMEOUT_MINUTES, server_default=str(rules.PILOT_ACCEPT_TIMEOUT_MINUTES)
    )


class CareVisit(Base):
    __tablename__ = "care_visit"
    __table_args__ = (
        Index(
            "uq_care_visit_open_elder",
            "elder_id",
            unique=True,
            sqlite_where=text("outcome = ''"),
            postgresql_where=text("outcome = ''"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id"))
    ticket_id: Mapped[int] = mapped_column(ForeignKey("ticket.id", ondelete="CASCADE"), unique=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"))
    routed_at: Mapped[datetime | None] = mapped_column(DateTime)
    assignment_stage: Mapped[str] = mapped_column(String(16), default="primary", server_default="primary")
    shift_id: Mapped[int | None] = mapped_column(ForeignKey("care_duty_shift.id", ondelete="SET NULL"))
    fallback_prompted_at: Mapped[datetime | None] = mapped_column(DateTime)
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime)
    accepted_backfilled: Mapped[bool | None]
    arrived_backfilled: Mapped[bool | None]
    replied_backfilled: Mapped[bool | None]
    outcome: Mapped[str] = mapped_column(String(20), default="")
    handoff: Mapped[str] = mapped_column(String(120), default="")
    elder: Mapped[Elder] = relationship()
    ticket: Mapped[Ticket] = relationship()


class CareSubmission(Base):
    """同一个家属请求键终身关联原单。不同家属提交到同一单时，各自保存授权版本。"""

    __tablename__ = "care_submission"

    id: Mapped[int] = mapped_column(primary_key=True)
    visit_id: Mapped[int] = mapped_column(ForeignKey("care_visit.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[int] = mapped_column(ForeignKey("resident.id", ondelete="CASCADE"), index=True)
    grant_version: Mapped[int]
    request_key: Mapped[str] = mapped_column(String(48))
    explanation: Mapped[str] = mapped_column(String(120), default="")
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime)
    visit: Mapped[CareVisit] = relationship()
    __table_args__ = (Index("uq_care_submission_family_key", "family_id", "request_key", unique=True),)


class CareAccess(Base):
    __tablename__ = "care_access"
    __table_args__ = (Index("ix_care_access_elder_id_id", "elder_id", "id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    elder_id: Mapped[int] = mapped_column(ForeignKey("elder.id", ondelete="CASCADE"))
    # 操作者身份和显示名都记下来，以便改名后查记录。这里不保存手机号、健康字段或核实说明。
    actor_id: Mapped[int]
    actor_name: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(24))
    reference: Mapped[str] = mapped_column(String(25), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
