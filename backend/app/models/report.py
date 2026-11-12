"""报告解读（A，D-133）：居民拍的体检单、化验单，识别成结构化指标并用大白话解释。

规则见 docs/rules/report.md。照片识别完就删（D-108 同样做法），只留识别出的指标和解读。
报告按敏感数据处理：只有本人和老人档案里的授权家属能看（D-208），同户成员也不行。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class Report(Base):
    """一份报告。items 每项：name 名称、value 结果、unit 单位、range 参考范围、flag（rules.FLAGS）、plain 大白话、recheck 要不要复查；
    rechecks 每项：item 哪项、why 为什么、department 看哪个科（rules.DEPARTMENTS）。"""

    __tablename__ = "report"
    __table_args__ = (Index("ix_report_resident", "resident_id", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))  # 谁的报告
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    kind: Mapped[str] = mapped_column(String(10))  # rules.KINDS
    title: Mapped[str] = mapped_column(String(60))  # 「血常规」「2026 年度体检」
    hospital: Mapped[str] = mapped_column(String(60), default="")
    report_date: Mapped[date | None] = mapped_column(Date)
    pages: Mapped[int] = mapped_column(default=1)
    summary: Mapped[str] = mapped_column(Text, default="")  # 总的说一说
    items: Mapped[list] = mapped_column(JSON)
    rechecks: Mapped[list] = mapped_column(JSON)
    urgent: Mapped[bool] = mapped_column(default=False)  # 有明显异常、建议尽快就医的
    cost_yuan: Mapped[float] = mapped_column(Float, default=0)
    note: Mapped[str] = mapped_column(Text, default="")  # 居民自己记一笔
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
