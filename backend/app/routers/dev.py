"""开发模式专用：在没有呼救设备和居民端时，模拟外部事件，方便演示和联调。DEV_MODE=0 时不挂载。"""

import random

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.elders import Elder
from ..models.handoffs import Handoff, HandoffMessage
from ..models.houses import Resident
from ..models.staff import Staff
from ..serial.alerts import alert_out
from ..serial.handoffs import handoff_out
from ..services.alerts import raise_sos
from ..timeutil import utcnow

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev", tags=["开发模拟"], dependencies=[Depends(current_staff)])

SAMPLE_CHATS = [
    (
        "物业费账单有疑问",
        [
            "我家这个月物业费怎么比上个月多了 80 块？",
            "您好，物业费按建筑面积 × 单价计算，本月包含公摊电费分摊。需要我帮您转人工核对明细吗？",
            "转人工吧，我要看明细",
        ],
    ),
    (
        "投诉邻居噪音",
        [
            "楼上每天晚上十一点还在拖椅子，说了好几次了",
            "非常理解您的困扰。噪音问题需要物业管家上门协调，我帮您转接物业客服。",
        ],
    ),
    (
        "报修描述不清，要求人工",
        ["家里有个东西坏了你们来看看", "请问是哪类问题呢？水电、门窗、管道还是其他？", "说不清楚，叫个人来跟我说"],
    ),
]


class SosIn(BaseModel):
    elder_id: int | None = None


@router.post("/sos")
def simulate_sos(body: SosIn, db: Session = Depends(get_db), staff: Staff = Depends(current_staff)):
    elder = db.get(Elder, body.elder_id) if body.elder_id else random.choice(db.scalars(select(Elder)).all())
    alert = raise_sos(db, elder)
    db.commit()
    return alert_out(alert, include_health_note=staff.role in {"manager", "admin"})


@router.post("/handoff")
def simulate_handoff(db: Session = Depends(get_db)):
    resident = random.choice(db.scalars(select(Resident)).all())
    reason, lines = random.choice(SAMPLE_CHATS)
    handoff = Handoff(resident=resident, reason=reason, status="waiting", created_at=utcnow())
    for i, text in enumerate(lines):
        handoff.messages.append(HandoffMessage(sender="resident" if i % 2 == 0 else "ai", text=text, at=utcnow()))
    handoff.messages.append(HandoffMessage(sender="system", text="智能体已转人工，等待物业客服接入", at=utcnow()))
    db.add(handoff)
    db.commit()
    return handoff_out(handoff, detail=True)
