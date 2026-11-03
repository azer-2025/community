"""历史告警与一条进行中的未报平安（值班告警处置 / 呼救链路，B / A）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.alerts import Alert, AlertEvent
from ..models.elders import Elder
from ..rules.eldercare import ALERT_KIND
from ..timeutil import cn_today

REQUIRES = ("elders",)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    elders = db.scalars(select(Elder).order_by(Elder.id)).all()
    # 历史告警（已处置）
    for _ in range(7):
        e = rng.choice(elders)
        at = now - timedelta(days=rng.uniform(0.5, 13))
        kind = rng.choice(["sos", "sos", "no_checkin"])
        a = Alert(
            elder=e,
            kind=kind,
            status="handled",
            created_at=at,
            handled_at=at + timedelta(seconds=rng.randint(40, 600)),
            handled_by="刘值班",
            outcome=rng.choice(["误触", "已联系家属处理", "上门查看无碍"]),
        )
        a.events.append(AlertEvent(at=at, text=f"{ALERT_KIND[kind]}触发（设备 {e.device_id}）"))
        a.events.append(
            AlertEvent(
                at=at + timedelta(seconds=3), text=f"已电话 + 短信通知 {e.contacts[0].relation} {e.contacts[0].name}"
            )
        )
        a.events.append(AlertEvent(at=a.handled_at, text=f"刘值班 确认已处置：{a.outcome}"))
        db.add(a)
    # 一条进行中的“未报平安”
    lazy = elders[3]
    lazy.last_checkin = cn_today() - timedelta(days=1)
    a = Alert(elder=lazy, kind="no_checkin", status="escalated", created_at=now - timedelta(minutes=18))
    a.events.append(AlertEvent(at=a.created_at, text=f"今日 {lazy.checkin_time} 未报平安，已语音提醒老人"))
    a.events.append(
        AlertEvent(
            at=a.created_at + timedelta(minutes=10),
            text=f"老人未响应，已短信提醒 {lazy.contacts[0].relation} {lazy.contacts[0].name}",
        )
    )
    a.events.append(AlertEvent(at=a.created_at + timedelta(minutes=15), text="家属 5 分钟未确认，已升级值班"))
    db.add(a)
