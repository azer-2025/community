"""AI 用药提醒（A，D-108）：同意、药盒识别、药品与用法、提醒计划、服药记录（A2-49）。

规则见 docs/rules/medication.md。药都记在吃药的人（居民）名下；同户成员可以帮着加，记下是谁加的。
识别结果（medication_scan）只是草稿，居民核对确认后才建药（medication）和提醒计划（medication_plan）。
服药记录（medication_dose）由到点提醒生成（A4-36），一期这次只建表。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MedicationConsent(Base):
    """吃药的人本人点的同意（D-108）。同意的内容改了升版本（rules.CONSENT_VERSION），旧版本的要重新同意。"""

    __tablename__ = "medication_consent"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    version: Mapped[int] = mapped_column(Integer)
    agreed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MedicationScan(Base):
    """一次拍药盒识别。照片识别完就删，只留结果；居民确认后 medication_id 指向建好的药。"""

    __tablename__ = "medication_scan"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)  # 给谁加药
    scanned_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 谁拍的（本人或同户成员）
    result: Mapped[dict] = mapped_column(JSON)  # 识别结果，格式见 services/medication.py 的 Recognized
    cost_yuan: Mapped[float] = mapped_column(Float, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    medication_id: Mapped[int | None] = mapped_column(ForeignKey("medication.id"))


class Medication(Base):
    """居民确认过的一种药和吃法。range 用法（一次 1～2 片）确认时由居民定成一个数。"""

    __tablename__ = "medication"
    __table_args__ = (Index("ix_medication_resident", "resident_id", "stopped_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 吃药的人
    name: Mapped[str] = mapped_column(String(60))
    spec: Mapped[str] = mapped_column(String(60), default="")  # 规格，如 10mg×30片
    route: Mapped[str] = mapped_column(String(20), default="")  # 口服、外用、滴眼、舌下含服……
    dose: Mapped[float | None] = mapped_column(Float)  # 每次多少；外用「适量」的是空
    dose_unit: Mapped[str] = mapped_column(String(10), default="")  # rules.DOSE_UNITS
    times_per_day: Mapped[int | None] = mapped_column(Integer)  # 必要时吃的是空
    timing: Mapped[str] = mapped_column(String(20), default="")  # rules.TIMINGS 的键
    as_needed: Mapped[bool] = mapped_column(Boolean, default=False)  # 必要时吃：不建定时提醒
    note: Mapped[str] = mapped_column(String(200), default="")
    scan_id: Mapped[int | None] = mapped_column(Integer)  # 从哪次识别来的；手动填的是空
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    confirmed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)  # 疗程结束日，长期吃的是空（A3-36 按规格算）
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime)


class MedicationPlan(Base):
    """提醒计划：一种药每天的一个提醒时刻。"""

    __tablename__ = "medication_plan"
    id: Mapped[int] = mapped_column(primary_key=True)
    medication_id: Mapped[int] = mapped_column(ForeignKey("medication.id"), index=True)
    at: Mapped[str] = mapped_column(String(5))  # 北京时间 HH:MM
    dose: Mapped[float | None] = mapped_column(Float)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


# 服药记录的状态：等着吃 → 吃了 / 没吃
PENDING, TAKEN, MISSED = "pending", "taken", "missed"


class MedicationDose(Base):
    """服药记录：某一天某个提醒时刻那一次，吃没吃、怎么记的（点按钮、电话按 1、家属代记）。"""

    __tablename__ = "medication_dose"
    __table_args__ = (Index("ix_medication_dose_due", "resident_id", "due_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("medication_plan.id"))
    medication_id: Mapped[int] = mapped_column(ForeignKey("medication.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    due_at: Mapped[datetime] = mapped_column(DateTime)  # UTC
    status: Mapped[str] = mapped_column(String(10), default=PENDING)
    recorded_at: Mapped[datetime | None] = mapped_column(DateTime)
    recorded_by: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    method: Mapped[str] = mapped_column(String(10), default="")  # button、phone、family
