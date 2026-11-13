"""心理陪伴演示数据（D-134）：演示登录的居民倾诉过几句、做过一次 PHQ-9 和一次 GAD-7（都是轻度）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models.mind import MindTest, MindTurn
from ..services import mind as service
from .companion import demo_resident

REQUIRES = ("houses",)

CHAT = [
    (
        "最近工作压力好大，晚上老是睡不着",
        "attention",
        "听起来你最近真的很累，白天绷着、晚上也放不下。睡不着的时候，脑子里一般在想些什么呢？",
    ),
    (
        "总担心项目做不完，被领导批评",
        "none",
        "担心做不完、怕被批评，这种心一直悬着的感觉确实很耗人。这样的状态大概持续多久了？",
    ),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = demo_resident(db)
    if demo is None:
        return
    start = now - timedelta(days=2, hours=3)
    for i, (said, risk, reply) in enumerate(CHAT):
        at = start + timedelta(minutes=5 * i)
        db.add(MindTurn(resident_id=demo.id, role="user", text=said, risk=risk, risk_by="model", created_at=at))
        db.add(MindTurn(resident_id=demo.id, role="ai", text=reply, risk=risk, created_at=at))
    for scale, answers, days in (("phq9", [1, 1, 2, 1, 0, 1, 1, 0, 0], 2), ("gad7", [1, 2, 1, 1, 0, 1, 0], 9)):
        score, level, high = service.score(scale, answers)
        db.add(
            MindTest(
                resident_id=demo.id,
                scale=scale,
                answers=answers,
                score=score,
                level=level,
                high_risk=high,
                created_at=now - timedelta(days=days),
            )
        )
