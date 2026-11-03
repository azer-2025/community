"""通知与活动、活动报名（通知与活动，B）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.notices import Notice, Signup

REQUIRES = ("houses",)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    # 通知与活动
    today9 = now.replace(hour=1, minute=0, second=0, microsecond=0)  # 北京时间 9:00
    db.add_all(
        [
            Notice(
                kind="notice",
                title="11 月 12 日 9:00–15:00 2 单元停水检修",
                body="二次供水泵房检修，请提前储水。如有特殊情况请联系物业。",
                published=True,
                created_at=now - timedelta(days=2),
            ),
            Notice(
                kind="notice",
                title="冬季消防安全提示",
                body="请勿在楼道堆放杂物、电动车不得进楼充电。",
                published=True,
                created_at=now - timedelta(days=5),
            ),
            Notice(
                kind="notice",
                title="物业费缴纳通知（2026 年度）",
                body="可在公众号「我的」-「缴费」在线缴纳。",
                published=False,
                created_at=now - timedelta(hours=6),
            ),
        ]
    )
    activities = [
        Notice(
            kind="activity",
            title="银发智能手机课堂",
            body="教老人用微信视频、健康码、呼救按钮。",
            place="1 栋架空层活动室",
            start_at=today9 + timedelta(days=3),
            end_at=today9 + timedelta(days=3, hours=2),
            capacity=30,
            published=True,
            created_at=now - timedelta(days=3),
        ),
        Notice(
            kind="activity",
            title="周末亲子手工：做灯笼",
            body="材料物业提供，每户限 1 大 1 小。",
            place="小区中心广场",
            start_at=today9 + timedelta(days=5, hours=5),
            end_at=today9 + timedelta(days=5, hours=7),
            capacity=20,
            published=True,
            created_at=now - timedelta(days=1),
        ),
        Notice(
            kind="activity",
            title="义诊：量血压测血糖",
            body="社区卫生服务中心医生到场。",
            place="物业服务中心门口",
            start_at=today9 + timedelta(days=8),
            capacity=0,
            published=False,
            created_at=now - timedelta(hours=3),
        ),
    ]
    db.add_all(activities)
    db.flush()
    for act, n in zip(activities, (21, 9, 0), strict=True):
        for r in rng.sample(residents, n):
            act.signups.append(Signup(resident=r, created_at=now - timedelta(hours=rng.uniform(1, 60))))
