"""转人工会话（人工转接与坐席，B）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.handoffs import Handoff, HandoffMessage
from ..models.houses import Resident
from ..models.staff import Staff

REQUIRES = ("houses", "staff")


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    # 转人工会话
    chats = [
        (
            "waiting",
            "物业费账单有疑问",
            [
                "我家这个月物业费怎么比上个月多了 80 块？",
                "物业费按面积 × 单价计算，本月含公摊电费。需要转人工核对明细吗？",
                "要",
            ],
        ),
        (
            "waiting",
            "投诉邻居噪音",
            ["楼上每天晚上十一点还在拖椅子", "理解您的困扰，噪音需要物业管家上门协调，我帮您转接。"],
        ),
        (
            "active",
            "装修申请",
            ["我想下个月装修厨房，要办什么手续？", "需要提交装修申请表和施工方资质，具体押金标准我帮您转人工确认。"],
        ),
    ]
    kefu = None
    for status, reason, lines in (
        chats + [("closed", "停车位咨询", ["地下车库还有月租车位吗？", "我帮您转人工查询。"])] * 1
    ):
        h = Handoff(
            resident=rng.choice(residents),
            reason=reason,
            status=status,
            created_at=now - timedelta(minutes=rng.randint(2, 40)),
        )
        for i, text in enumerate(lines):
            h.messages.append(
                HandoffMessage(
                    sender="resident" if i % 2 == 0 else "ai", text=text, at=h.created_at + timedelta(seconds=20 * i)
                )
            )
        h.messages.append(
            HandoffMessage(
                sender="system", text="智能体已转人工，等待物业客服接入", at=h.created_at + timedelta(seconds=70)
            )
        )
        if status in ("active", "closed"):
            kefu = kefu or db.scalar(select(Staff).where(Staff.username == "kefu"))
            h.staff = kefu
            h.messages.append(
                HandoffMessage(
                    sender="system", text=f"物业客服 {kefu.name} 已接入", at=h.created_at + timedelta(seconds=90)
                )
            )
            h.messages.append(
                HandoffMessage(
                    sender="staff",
                    text="您好，我是物业客服小王，我来帮您处理。",
                    at=h.created_at + timedelta(seconds=100),
                )
            )
        if status == "closed":
            h.closed_at = h.created_at + timedelta(minutes=6)
        db.add(h)
