"""康复训练演示数据（A，D-133）：演示登录的居民 12 天前开始练「腰背放松强化」，大多数天都练了（有几天只练了一部分），
疼痛评分从 5 分慢慢降到 2 分。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.rehab import RehabPlan, RehabSession
from ..rules import rehab as rules
from ..timeutil import cn_date, cn_day_start

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"
PROGRAM = "back"
DAYS = 12


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if demo is None:
        return
    today = cn_date(now)
    start = today - timedelta(days=DAYS)
    plan = RehabPlan(
        resident_id=demo.id,
        program=PROGRAM,
        start_date=start,
        note="久坐腰酸两年，上个月搬东西后加重，骨科看过排除了腰椎间盘突出，医生建议做腰背肌锻炼",
        created_at=now - timedelta(days=DAYS),
    )
    db.add(plan)
    db.flush()
    exercises = rules.PROGRAMS[PROGRAM]["exercises"]
    for back in range(DAYS, 0, -1):
        day = today - timedelta(days=back)
        if back in (9, 4):  # 有两天没练
            continue
        partial = back in (11, 6)
        done = [
            {"key": e["key"], "sets": e["sets"] - (1 if partial and i >= 3 else 0), "done": not (partial and i >= 3)}
            for i, e in enumerate(exercises)
        ]
        pain = max(2, 5 - (DAYS - back) // 3 + rng.choice((0, 0, 1)))
        db.add(
            RehabSession(
                plan_id=plan.id,
                resident_id=demo.id,
                day=day,
                exercises=done,
                complete=not partial,
                seconds=rng.randint(14, 22) * 60,
                pain=pain,
                note="早上起来腰有点僵，练完松快多了" if back == 7 else "",
                created_at=cn_day_start(day) + timedelta(hours=19, minutes=rng.randint(0, 50)),
            )
        )
    db.flush()
