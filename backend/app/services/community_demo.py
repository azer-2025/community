"""演示数据保鲜（D-264）：种子活动放着会过期，报名就 409。

做法和 `services/shop_demo.py`（D-227）一样：**只在 DEV_MODE** 下，把已发布、已经结束的活动
整体往后顺延整周，保持星期几和时长不变；没结束的不动。生产环境直接返回 0，不碰任何数据。
"""

import logging
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEV_MODE
from ..models.notices import Notice
from ..timeutil import utcnow
from . import jobs

log = logging.getLogger(__name__)
WEEK = timedelta(days=7)
GRACE = timedelta(days=1)  # 留一天缓冲：明天结束的也算"还能报"


def _shift(start: datetime, end: datetime, now: datetime) -> timedelta:
    """算要往后挪多少周，才能让结束时间落在「明天之后」。"""
    delta = WEEK
    while end + delta < now + GRACE:
        delta += WEEK
    return delta


DEMO_TALENTS = [
    ("tutor", "家庭辅导 8 年，小学到初中都能带", 45),
    ("cooking", "家常菜 20 年，可上门做饭", 60),
    ("editing", "短视频剪辑 5 年，手机剪映手把手教", 80),
]
DEMO_TALENT_RESIDENTS = [900001, 900002, 900003, 900004, 900005, 900006, 900007, 900008]


def _ensure_talents(db: Session) -> int:
    """演示环境补几个不同技能的达人（D-314）：只在 DEV_MODE，缺了才建。"""
    from ..models.community import CommunityTalent, CommunityTalentSlot
    from ..models.houses import Resident

    existing = {row.resident_id: row for row in db.scalars(select(CommunityTalent)).all()}
    have_skills = {s for row in existing.values() for s in (row.skills or [])}
    made = 0
    for key, intro, price in DEMO_TALENTS:
        if key in have_skills:
            continue
        free_id = next((rid for rid in DEMO_TALENT_RESIDENTS if rid not in existing), None)
        if free_id is None:
            break
        if db.get(Resident, free_id) is None:
            continue
        talent = CommunityTalent(
            resident_id=free_id,
            skills=[key],
            intro=intro,
            price_fen=price * 100,
            price_unit="次",
            service_area="1–5 号楼",
            accepts_home=True,
            status="active",
            service_count=0,
        )
        db.add(talent)
        db.flush()
        base = utcnow().replace(minute=0, second=0, microsecond=0)
        for day in (1, 2, 3):
            start = base + timedelta(days=day, hours=19)
            db.add(
                CommunityTalentSlot(
                    talent_id=talent.id,
                    start_at=start,
                    end_at=start + timedelta(hours=2),
                    state="free",
                )
            )
        existing[free_id] = talent
        have_skills.add(key)
        made += 1
    if made:
        db.commit()
    return made


def refresh(db: Session, now: datetime) -> int:
    """把过期的已发布活动顺延到未来；返回挪了几场。"""
    if not DEV_MODE:
        return 0
    _ensure_talents(db)
    rows = list(db.scalars(select(Notice).where(Notice.kind == "activity", Notice.published.is_(True))))
    moved = 0
    for notice in rows:
        end = notice.end_at or notice.start_at
        start = notice.start_at or end
        if end is None or start is None or end >= now:
            continue
        delta = _shift(start, end, now)
        notice.start_at = start + delta
        notice.end_at = end + delta
        moved += 1
    if moved:
        db.commit()
        log.info("演示活动顺延了 %d 场", moved)
    return moved


@jobs.daily("community.refresh_demo", "05:10")
def refresh_job(db: Session, now: datetime) -> int:
    """每天 05:10 跑一次：演示活动永远在「这周」。"""
    return refresh(db, now)
