"""政策申报（B，D-203）：企业画像（B2-64）。政策匹配（B3-45）拿它对照 docs/policy.md 第 3 节「企业字段」的结构化条件。

企业名称、统一社会信用代码、地址、职工人数、行业已经在 A 的企业表里（D-106），这里不重复存，匹配时一起读；
画像只存其余几项。企业管理员在企业端「企业画像」页录入（B3-65）。金额用万元，和政策原文的口径一致。
"""

from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class EnterpriseProfile(Base):
    __tablename__ = "enterprise_profile"
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"), unique=True)  # 一家企业一份画像
    register_area: Mapped[str] = mapped_column(String(10), default="")  # 注册地：汉阳区 / 武汉市其他区 / 武汉市外
    founded_on: Mapped[date | None] = mapped_column(Date)  # 成立日期，成立年限按它算
    revenue_wan: Mapped[int | None] = mapped_column(Integer)  # 上年营业收入（万元）
    rd_expense_wan: Mapped[int | None] = mapped_column(Integer)  # 上年研发费用（万元），研发费用占比 = 它 ÷ 营业收入
    invention_patents: Mapped[int] = mapped_column(Integer, default=0)  # 知识产权：发明专利（件）
    utility_models: Mapped[int] = mapped_column(Integer, default=0)  # 实用新型（件）
    software_copyrights: Mapped[int] = mapped_column(Integer, default=0)  # 软件著作权（件）
    qualifications: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 已有资质：高新技术企业、科技型中小企业……
    credit: Mapped[str] = mapped_column(String(10), default="正常")  # 信用：正常 / 有失信记录
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("enterprise_member.id"))  # 最后改的企业成员
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
