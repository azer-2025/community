"""AI 绘画作品（B，D-203、D-205）。

一次生成一条：卡通头像、节日贺卡、画作变动画。每户每月免费次数按本户当月未失败作品的 cost 合计算（B2-45），失败不扣次数。
状态：queued 排队中 / running 生成中 / done 完成 / failed 失败（A 的生图接入返回，D-203）。
原照片 30 天后删除、作品保存 1 年（D-203），到期删除由定时任务按 created_at 做。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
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
