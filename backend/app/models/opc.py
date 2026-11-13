"""接单赚钱（D-124、D-140，docs/rules/opc.md）：手艺人主页、审核与推荐置顶。

- 代码里的域名、表名还叫 opc / opc_studio（D-124 起的名字）；居民看到的是「接单赚钱」「手艺人」。
- 需求不另建表，就是邻里社区的需求帖（community_post，kind=help）；手艺人「帮过几次」= 他被选中、已解决的需求条数，现算不存。
- D-140 去掉了共享空间预约、活动报名（迁移 0055 删了 opc_space、opc_booking、opc_event、opc_signup）。
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .houses import Resident


class OpcStudio(Base):
    """手艺人主页。一位居民一个；改了主页回到审核中（rules.STUDIO_FLOW）。"""

    __tablename__ = "opc_studio"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    name: Mapped[str] = mapped_column(String(16))  # 招牌名
    field: Mapped[str] = mapped_column(String(10), index=True)  # rules.FIELDS
    intro: Mapped[str] = mapped_column(Text, default="")
    available: Mapped[str] = mapped_column(String(30), default="")  # 有空的时间，如「周末全天、工作日晚上」
    # 会做的活：[{"name": "修空调", "price": "上门 50 元"}]，最多 rules.SERVICES_MAX 项
    services: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)  # rules.STUDIO_STATUS
    reject_reason: Mapped[str] = mapped_column(String(100), default="")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime)  # 第一次上线的时间，「上线 N 天」用
    # 推荐置顶：社区运营在后台开（rules.PINNED_MAX）；空 = 没推荐。推荐的按开的先后排在最前
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    owner: Mapped[Resident] = relationship()
