"""5 位维修师傅与排班（师傅端，B）。"""

import random
from datetime import datetime

from sqlalchemy.orm import Session

from ..models.workers import Worker
from ._common import phone

REQUIRES: tuple[str, ...] = ()

WORKERS = [
    ("杨师傅", "水电,综合", "1 单元", "12345"),
    ("黄师傅", "管道,水电", "2 单元", "12346"),
    ("赵师傅", "门窗,综合", "全楼", "23457"),
    ("吴师傅", "电梯", "全楼", "1234567"),
    ("孙师傅", "燃气,管道,综合", "全楼", "13567"),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for name, skills, area, shift_days in WORKERS:
        db.add(Worker(name=name, phone=phone(rng), skills=skills, area=area, shift_days=shift_days))
