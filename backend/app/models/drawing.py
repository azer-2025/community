"""AI 绘画作品（B，D-203、D-205）。

一次生成一条：卡通头像、节日贺卡、画作变动画。每户每月免费次数按本户当月未失败作品的 cost 合计算（B2-45），失败不扣次数。
状态：queued 排队中 / running 生成中 / done 完成 / failed 失败（A 的生图接入返回，D-203）。
原照片 30 天后删除、作品保存 1 年（D-203），到期删除由定时任务按 created_at 做。
作品文件都带「AI 生成」标识（A2-63、B3-34），labeled 记这件作品的文件是不是已经加过（之前存的由 relabel 命令补）。
冲印单（B3-35、B3-36）：一件作品印一种尺寸若干张，付款走 A 的支付（services/payments.py，业务类型 print），
付好后冲印商接单、印、送小区驿站，驿站员登记到站（生成取件码，同时在快递驿站登记一件包裹，D-233）和取件。
作品状态多一个 blocked 没通过审核（B4-65）：照片或画出来的作品识图审核不通过，error 里是给居民看的原因。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class DrawingWork(Base):
    __tablename__ = "drawing_work"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"), index=True)  # 计次按户
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    kind: Mapped[str] = mapped_column(String(10))  # avatar 卡通头像 / card 节日贺卡 / animate 画作变动画
    style: Mapped[str] = mapped_column(
        String(20), default=""
    )  # 风格 key（agents/drawing/avatar-styles.toml）或贺卡模板
    source_file_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 居民上传的照片
    result_file_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 生成的图片 / 视频
    thumb_file_ids: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 缩略图，和 result_file_ids 一一对应
    text: Mapped[str] = mapped_column(String(200), default="")  # 贺卡祝福语
    cost: Mapped[int] = mapped_column(Integer, default=1)  # 扣几次：头像、贺卡 1 次，动画 2 次
    status: Mapped[str] = mapped_column(String(10), default="queued", index=True)
    task_id: Mapped[str] = mapped_column(String(80), default="")  # 生图任务编号，查进度用
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
    labeled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())  # 文件已带 AI 生成标识
    share_token: Mapped[str | None] = mapped_column(String(32), unique=True)  # 分享链接（B3-33），取消分享清空


class PrintOrder(Base):
    """冲印单。状态见 rules/drawing.py 的 PRINT_STATUS，往下走一步见 PRINT_FLOW。金额用分。"""

    __tablename__ = "print_order"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    work_id: Mapped[int] = mapped_column(ForeignKey("drawing_work.id"))
    size: Mapped[str] = mapped_column(String(10))  # rules/drawing.py 的 PRINT_SIZES
    qty: Mapped[int] = mapped_column(Integer)
    unit_fen: Mapped[int] = mapped_column(Integer)  # 下单时的单价，之后改价不影响已下的单
    amount_fen: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10), default="unpaid", index=True)
    pay_no: Mapped[str] = mapped_column(String(32), default="")  # 支付单号（pay_order.no）
    pickup_code: Mapped[str] = mapped_column(String(8), default="")  # 到驿站时生成
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime)  # 冲印商接单（B4-64）
    accepted_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    printed_at: Mapped[datetime | None] = mapped_column(DateTime)
    printed_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime)
    arrived_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    picked_at: Mapped[datetime | None] = mapped_column(DateTime)
    picked_by: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)
