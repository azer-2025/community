"""快递驿站：包裹（B，docs/survey/parcel-station.md、D-203）。

驿站员在后台驿站页入库（B2-61），或每天导入驿站 App 导出的 Excel（B5-55）。按手机尾号匹配 B 的居民档案，尾号重复时驿站员选楼栋；
取件码以驿站系统为准，导入时带过来，不另生成。状态：waiting 待取 / picked 已取 / returned 已退回。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class Parcel(Base):
    __tablename__ = "parcel"
    proxy_name: Mapped[str | None] = mapped_column(String(40))
    proxy_tail: Mapped[str | None] = mapped_column(String(4))
    handling_note: Mapped[str | None] = mapped_column(String(200))
    handled_by: Mapped[int | None] = mapped_column(Integer)
    id: Mapped[int] = mapped_column(primary_key=True)
    tracking_no: Mapped[str] = mapped_column(String(40), unique=True)  # 运单号
    carrier: Mapped[str] = mapped_column(String(20), default="")  # 快递公司
    phone_tail: Mapped[str] = mapped_column(String(4), index=True)  # 收件人手机尾号
    house_id: Mapped[int | None] = mapped_column(ForeignKey("house.id"), index=True)  # 匹配到的住户，没匹配上为空
    pickup_code: Mapped[str] = mapped_column(String(20))  # 取件码
    status: Mapped[str] = mapped_column(String(10), default="waiting", index=True)
    source: Mapped[str] = mapped_column(String(10), default="manual")  # manual 驿站员入库 / import 导入
    in_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)  # 入库时间，滞留提醒按它算
    out_at: Mapped[datetime | None] = mapped_column(DateTime)  # 出库时间
    operator_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))  # 入库的驿站员，导入为空
