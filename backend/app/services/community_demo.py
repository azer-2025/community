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


def refresh(db: Session, now: datetime) -> int:
    """把过期的已发布活动顺延到未来；返回挪了几场。"""
    if not DEV_MODE:
        return 0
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
