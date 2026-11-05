"""后台账号与权限（B）：账号、操作日志。"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class Staff(Base):
    """后台账号：物业与平台人员。角色、密码规则、登录锁定见 rules.staff。"""

    __tablename__ = "staff"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    role: Mapped[str] = mapped_column(String(20))
    phone: Mapped[str] = mapped_column(String(20), default="")
    password_hash: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # 管理员新建账号或重置密码后为真：登录时先改密码才发令牌（B2-09）
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    # 连续输错密码的次数和锁定到什么时候（B2-11）
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime)
    # 令牌版本：写进登录令牌，每次请求比对（deps.current_staff）。重置密码、停用时加 1，之前发出的令牌全部作废
    token_version: Mapped[int] = mapped_column(Integer, default=0)


class OperationLog(Base):
    """后台操作日志（B2-07）：谁、在什么时间、从哪个 IP、对什么做了什么。动作见 services.staff.OPERATIONS。"""

    __tablename__ = "operation_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    staff_id: Mapped[int] = mapped_column(ForeignKey("staff.id"), index=True)
    staff_name: Mapped[str] = mapped_column(String(40))  # 操作时的姓名，账号改名后日志不变
    action: Mapped[str] = mapped_column(String(30), index=True)
    target: Mapped[str] = mapped_column(String(80))  # 操作对象，如「工单 BX20261105001」「账号 guanjia」
    detail: Mapped[str] = mapped_column(Text, default="")
    ip: Mapped[str] = mapped_column(String(45), default="")
