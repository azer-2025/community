"""心理陪伴（D-134，docs/rules/mind.md）：倾诉、量表测评、转专业咨询师。倾诉和测评只有本人看得到，能一键删掉。"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class MindTurn(Base):
    """倾诉的一句。role：user 居民、ai 陪伴；risk 是居民这句的风险（rules.RISKS），由关键词或模型判断。"""

    __tablename__ = "mind_turn"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    text: Mapped[str] = mapped_column(Text)
    risk: Mapped[str] = mapped_column(String(10), default="none")
    risk_by: Mapped[str] = mapped_column(String(10), default="")  # words 关键词、model 模型
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MindTest(Base):
    """一次量表测评（PHQ-9、GAD-7）：每题选第几个选项（0～3）、总分、级别。"""

    __tablename__ = "mind_test"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    scale: Mapped[str] = mapped_column(String(10))
    answers: Mapped[list] = mapped_column(JSON)
    score: Mapped[int] = mapped_column(Integer)
    level: Mapped[str] = mapped_column(String(10))
    high_risk: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MindReferral(Base):
    """转专业心理咨询师：居民留电话和方便的时间，咨询师联系。删倾诉记录时不删，咨询师要联系。"""

    __tablename__ = "mind_referral"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    source: Mapped[str] = mapped_column(String(10))  # rules.REFERRAL_FROM
    phone: Mapped[str] = mapped_column(String(20))
    prefer: Mapped[str] = mapped_column(String(60), default="")  # 方便联系的时间
    note: Mapped[str] = mapped_column(Text, default="")  # 居民自己愿意写给咨询师的话
    status: Mapped[str] = mapped_column(String(10), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
