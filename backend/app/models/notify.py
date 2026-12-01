"""消息通知（A3-24～A3-26，D-119）：每个渠道一条发送记录；站内信就是 channel=app 的记录。"""

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class NotifyMessage(Base):
    __tablename__ = "notify_message"
    __table_args__ = (Index("ix_notify_inbox", "target", "target_id", "channel", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    channel: Mapped[str] = mapped_column(String(10))  # rules/notify.py 的 CHANNELS
    target: Mapped[str] = mapped_column(String(10))  # rules/notify.py 的 TARGETS
    target_id: Mapped[int | None] = mapped_column(Integer)  # 居民或员工编号；按手机号发的为空
    phone: Mapped[str] = mapped_column(String(20), default="")  # 短信、外呼发到哪个号
    biz: Mapped[str] = mapped_column(String(30), index=True)  # 哪个功能发的，如 medication、life
    title: Mapped[str] = mapped_column(String(60))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(300), default="")  # 居民端点开去哪，如 /s/medication/
    result: Mapped[str] = mapped_column(String(10))  # rules/notify.py 的 RESULTS
    reason: Mapped[str] = mapped_column(String(200), default="")  # 没发出、失败的原因
    cost_fen: Mapped[int] = mapped_column(Integer, default=0)
    provider: Mapped[str] = mapped_column(String(20), default="")  # 真发的服务商（aliyun）；只记录时为空
    provider_msg_id: Mapped[str] = mapped_column(String(60), default="")  # 服务商回执：短信 BizId、外呼 CallId
    template: Mapped[str] = mapped_column(String(40), default="")  # 用哪个报备模板，出问题按它去服务商后台查
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)  # 站内信点开的时间
