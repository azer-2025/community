"""AI 用药提醒（A，D-108）：同意、药盒识别、药品与用法、提醒计划、服药记录（A2-49）。

规则见 docs/rules/medication.md。药都记在吃药的人（居民）名下；同户成员可以帮着加，记下是谁加的。
识别结果（medication_scan）只是草稿，居民核对确认后才建药（medication）和提醒计划（medication_plan）。
服药记录（medication_dose）由到点提醒生成（A4-36），打电话记在 medication_call（A4-36、A4-37），
电话里怎么称呼记在 medication_profile（A5-37）。管家对话里记下的药也是一条识别记录（source=chat），同样要本人核对（D-121）。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text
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
    source: Mapped[str] = mapped_column(
        String(10), default="photo", server_default="photo"
    )  # photo 拍药盒、chat 管家记下的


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
    # 续药（A5-38）：stock_date 那天手上有 stock 这么多（单位同 dose_unit）；没填的按开始那天有一盒算
    stock: Mapped[float | None] = mapped_column(Float)
    stock_date: Mapped[date | None] = mapped_column(Date)
    refill_reminded_on: Mapped[date | None] = mapped_column(Date)  # 这一轮提醒过续药的日子（北京日期）


class MedicationPlan(Base):
    """提醒计划：一种药每天的一个提醒时刻。"""

    __tablename__ = "medication_plan"
    id: Mapped[int] = mapped_column(primary_key=True)
    medication_id: Mapped[int] = mapped_column(ForeignKey("medication.id"), index=True)
    at: Mapped[str] = mapped_column(String(5))  # 北京时间 HH:MM
    dose: Mapped[float | None] = mapped_column(Float)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime | None] = mapped_column(DateTime, default=utcnow)  # 从这以后的时间才提醒（A4-36）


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
    method: Mapped[str] = mapped_column(String(10), default="")  # rules.TAKE_METHODS 的键；记没吃的是空
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime)  # 发过到点消息的时间（A4-36）


class MedicationCall(Base):
    """一通提醒电话（A4-36、A4-37）：同一个人同一个提醒时间（due_at）最多打 rules.CALL_MAX 通，按键由服务商回调写回。"""

    __tablename__ = "medication_call"
    __table_args__ = (Index("ix_medication_call_due", "resident_id", "due_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    due_at: Mapped[datetime] = mapped_column(DateTime)  # 哪个提醒时间（UTC），和 medication_dose.due_at 对上
    phone: Mapped[str] = mapped_column(String(20))
    script: Mapped[str] = mapped_column(Text)  # 电话里念的话（rules 的念法）
    speech_rate: Mapped[int] = mapped_column(Integer)
    called_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    key: Mapped[str] = mapped_column(String(10), default="")  # 1 已经吃了、2 等一会儿、none 没接；空是还没回调
    answered_at: Mapped[datetime | None] = mapped_column(DateTime)  # 回调时间


class MedicationProfile(Base):
    """电话里怎么称呼（A5-37）：性别（rules.GENDERS）和自己填的称呼。本人和能帮着改的家人都能改。"""

    __tablename__ = "medication_profile"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    gender: Mapped[str] = mapped_column(String(10), default="")
    call_name: Mapped[str] = mapped_column(String(20), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
