"""AI 家庭安防（A3-61、A3-62，D-104、D-137）：设备、事件、每户布防状态。

- 设备（security_device）：居民输入设备编号 + 选类型绑定到自家；编号全局唯一，解绑后 house_id 清空、可以被别家再绑。
  `household` 记绑的人是业主组还是租户组（D-109），同户成员才看得到、收得到告警。
- 事件（security_event）：设备推来的统一事件（类型、级别、时间、截图 file_id、说明）；只收事件和一张截图，不拉视频流（A3-62）。
  记下推没推（撤防时有的事件只记不推）、建了哪张物业工单、谁标的已处理 / 误报。
- 布防状态（security_arm）：一户一条，在家撤防 / 外出布防（A4-57），谁、什么时候改的。
"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow


class SecurityDevice(Base):
    __tablename__ = "security_device"
    id: Mapped[int] = mapped_column(primary_key=True)
    no: Mapped[str] = mapped_column(String(40), unique=True)  # 设备上的编号（厂商序列号）
    kind: Mapped[str] = mapped_column(String(10))  # rules/security_home.py 的 DEVICE_TYPES
    name: Mapped[str] = mapped_column(String(20), default="")  # 装在哪：门口、厨房……
    house_id: Mapped[int | None] = mapped_column(ForeignKey("house.id"), index=True)  # 解绑后为空
    household: Mapped[str] = mapped_column(
        String(10), default=""
    )  # 业主组 owner / 租户组 tenant（services/household.py）
    bound_by: Mapped[int | None] = mapped_column(ForeignKey("resident.id"))
    bound_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime)  # 最近一次推事件
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SecurityEvent(Base):
    __tablename__ = "security_event"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("security_device.id"), index=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)  # 事件发生时设备绑在哪户
    household: Mapped[str] = mapped_column(String(10))
    kind: Mapped[str] = mapped_column(String(20))  # rules/security_home.py 的 EVENT_TYPES
    level: Mapped[str] = mapped_column(String(10))  # LEVELS
    at: Mapped[datetime] = mapped_column(DateTime, index=True)  # 设备上发生的时间
    detail: Mapped[str] = mapped_column(String(200), default="")  # 设备说明，如燃气浓度
    snapshot_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 截图；过了保存期删掉后为空
    snapshot_purged: Mapped[bool] = mapped_column(Boolean, default=False)
    armed: Mapped[bool] = mapped_column(Boolean, default=True)  # 事件来时是不是布防
    notified: Mapped[int] = mapped_column(Integer, default=0)  # 推给了几个人；撤防时只记不推的是 0
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("ticket.id"))
    status: Mapped[str] = mapped_column(String(12), default="new")  # EVENT_STATUS
    handled_by: Mapped[str] = mapped_column(String(40), default="")
    handled_at: Mapped[datetime | None] = mapped_column(DateTime)
    ai_note: Mapped[str] = mapped_column(String(300), default="")  # 看图模型对截图的说明（居民点了才看）
    simulated: Mapped[bool] = mapped_column(Boolean, default=False)  # 演示环境「模拟一个事件」来的
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    device: Mapped[SecurityDevice] = relationship()


class SecurityArm(Base):
    __tablename__ = "security_arm"
    __table_args__ = (UniqueConstraint("house_id", "household", name="uq_security_arm_household"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    household: Mapped[str] = mapped_column(String(10))
    armed: Mapped[bool] = mapped_column(Boolean, default=False)
    changed_by: Mapped[str] = mapped_column(String(40), default="")
    changed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
