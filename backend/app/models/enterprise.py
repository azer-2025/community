"""企业端（A，D-106）：写字楼里的企业、部门、成员（A2-38）。

企业由写字楼运营方在物业后台开通（第一个管理员一起开），之后成员由企业管理员邀请、停用、分部门（A2-40）。
一个手机号可以在几家企业里各有一个成员身份，登录后选企业（A2-39）；企业端令牌带成员编号和企业编号。
企业基本信息只存这一份，政策申报读 `GET /api/enterprise/me`（D-106）。
"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..rules.enterprise import MEMBER
from ..timeutil import utcnow


class Enterprise(Base):
    __tablename__ = "enterprise"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    credit_code: Mapped[str] = mapped_column(String(18), unique=True)  # 统一社会信用代码
    address: Mapped[str] = mapped_column(String(200), default="")
    headcount: Mapped[int | None] = mapped_column(Integer)  # 人数
    industry: Mapped[str] = mapped_column(String(60), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # 退租、停用后全体成员登录失效
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Department(Base):
    __tablename__ = "enterprise_department"
    __table_args__ = (UniqueConstraint("enterprise_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"))
    name: Mapped[str] = mapped_column(String(40))


class Member(Base):
    """企业的一个成员。同一个手机号在别家企业是另一条记录。"""

    __tablename__ = "enterprise_member"
    __table_args__ = (UniqueConstraint("enterprise_id", "phone"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"))
    phone: Mapped[str] = mapped_column(String(20), index=True)  # 登录用，按手机号找他在哪几家企业
    name: Mapped[str] = mapped_column(String(40))
    role: Mapped[str] = mapped_column(String(10), default=MEMBER)  # rules/enterprise.py 的 ROLES
    department_id: Mapped[int | None] = mapped_column(ForeignKey("enterprise_department.id"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # 停用后立即不能用（每次请求都查）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    enterprise: Mapped[Enterprise] = relationship()
    department: Mapped[Department | None] = relationship()
