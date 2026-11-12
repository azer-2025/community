"""AI 问诊（A，D-102、D-122）：健康信息同意、问诊对话、医生与排班、家庭医生签约、预约、转家庭医生。

规则见 docs/rules/health.md。
- 问诊对话（health_chat）只给同意过的居民保存，30 天后删（A4-45、A4-46）；没同意的对话不进库。
- 摘要跟对话走（撤回同意、删对话一起删）；随预约交给医生的摘要另存一份在预约单上，跟预约单走（D-102）。
- 家庭医生只看居民打开授权（shared）的那次问诊的摘要，不看完整对话（A5-40）。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class HealthConsent(Base):
    """问诊的健康信息单独同意（本人点的）。撤回就删掉这一行，连同已保存的对话和摘要。"""

    __tablename__ = "health_consent"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    version: Mapped[int] = mapped_column(Integer)
    agreed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class HealthChat(Base):
    """一次症状自查。messages 每条 {role: user/ai, text, at}，ai 的另带 triage、emergency。"""

    __tablename__ = "health_chat"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    title: Mapped[str] = mapped_column(String(40))  # 居民第一句话的开头
    messages: Mapped[list] = mapped_column(JSON, default=list)
    triage: Mapped[dict | None] = mapped_column(JSON)  # 最后一次给的分诊建议 {level, dept, reason, tips}
    emergency: Mapped[str] = mapped_column(String(10), default="")  # 说到过的危急症状代码
    summary: Mapped[dict | None] = mapped_column(JSON)  # 问诊摘要（A5-41），rules.SUMMARY_FIELDS
    summary_at: Mapped[datetime | None] = mapped_column(DateTime)
    shared: Mapped[bool] = mapped_column(Boolean, default=False)  # 授权签约家庭医生看摘要（A5-40），默认关
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class HealthDoctor(Base):
    """本中心的医生。family 是签约家庭医生；staff_id 是他登录后台用的 clinic 账号（没有账号的是空）。"""

    __tablename__ = "health_doctor"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(20))
    dept: Mapped[str] = mapped_column(String(10))  # rules.DEPTS
    title: Mapped[str] = mapped_column(String(20), default="")
    good_at: Mapped[str] = mapped_column(String(100), default="")
    family: Mapped[bool] = mapped_column(Boolean, default=False)
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"), unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class HealthShift(Base):
    """出诊排班：每周星期几（0 是周一）的上午或下午（rules.HALF_DAYS）。"""

    __tablename__ = "health_shift"
    __table_args__ = (UniqueConstraint("doctor_id", "weekday", "half"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("health_doctor.id"), index=True)
    weekday: Mapped[int] = mapped_column(Integer)
    half: Mapped[str] = mapped_column(String(2))


class HealthSigning(Base):
    """家庭医生签约：一位居民签一位家庭医生（名单由中心提供，A1-60）。"""

    __tablename__ = "health_signing"
    id: Mapped[int] = mapped_column(primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("health_doctor.id"), index=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    signed_on: Mapped[date] = mapped_column(Date)


class HealthAppointment(Base):
    """预约单（A4-42）。状态流转见 rules.APPT_FLOW；summary 是居民随预约交给医生的问诊摘要。"""

    __tablename__ = "health_appointment"
    __table_args__ = (Index("ix_health_appointment_slot", "doctor_id", "starts_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 看病的人
    booked_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 谁约的（本人、同户成员、授权家属）
    doctor_id: Mapped[int] = mapped_column(ForeignKey("health_doctor.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime, index=True)  # UTC
    status: Mapped[str] = mapped_column(String(10), default="pending")
    note: Mapped[str] = mapped_column(String(200), default="")
    summary: Mapped[dict | None] = mapped_column(JSON)
    summary_review: Mapped[str] = mapped_column(String(10), default="")  # 医生看了摘要：ok 有用、bad 不准
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    handled_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))  # 最后一次中心处理的账号
    moved_from: Mapped[datetime | None] = mapped_column(DateTime)  # 中心改时间前的时间
    move_reason: Mapped[str] = mapped_column(String(100), default="")
    cancelled_by: Mapped[str] = mapped_column(String(10), default="")  # resident / clinic
    cancel_reason: Mapped[str] = mapped_column(String(100), default="")
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime)  # 就诊前一天的提醒发了没有（A4-44）


class HealthReferral(Base):
    """转家庭医生（A5-43）：AI 判断不了时，居民点「请家庭医生看看」生成的请求。摘要是提交时的一份。"""

    __tablename__ = "health_referral"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("health_doctor.id"), index=True)
    question: Mapped[str] = mapped_column(String(500))
    summary: Mapped[dict | None] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(10), default="open")  # rules.REFERRAL_STATUS
    reply: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    replied_at: Mapped[datetime | None] = mapped_column(DateTime)


class HealthSos(Base):
    """危急拦截记录（A3-48，D-125）：居民在问诊里说到危急症状一次记一条，不存原话；通知了几位家人也记下，
    同一位居民 rules.FAMILY_GAP 内只通知一次，靠这张表判断。没同意保存健康信息的也记（只有代码和时间）。"""

    __tablename__ = "health_sos"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # rules.EMERGENCY 的键；模型判出要打 120 的是 model
    family_told: Mapped[int] = mapped_column(Integer, default=0)  # 这次通知了几位家人；30 分钟内重复的是 0
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
