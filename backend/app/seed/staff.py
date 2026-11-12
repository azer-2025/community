"""演示账号（后台账号与权限，B）。密码都是 _common.DEMO_PASSWORD。"""

import random
from datetime import datetime

from sqlalchemy.orm import Session

from ..models.staff import Staff
from ..security import hash_password
from ._common import DEMO_PASSWORD

REQUIRES: tuple[str, ...] = ()

ACCOUNTS = [
    ("admin", "平台管理员", "admin"),
    ("guanjia", "周管家", "manager"),
    ("zhuguan", "陈主管", "supervisor"),
    ("zhiban", "刘值班", "duty"),
    ("kefu", "王客服", "cs"),
    ("wangge", "孙网格", "grid"),
    ("yizhan", "钱驿站", "station"),
    ("chongyin", "汉阳快印社", "printer"),  # 冲印商（B3-36）
    ("caiwu", "何财务", "finance"),  # 物业财务（D-107）
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    for username, name, role in ACCOUNTS:
        db.add(Staff(username=username, name=name, role=role, password_hash=hash_password(DEMO_PASSWORD)))
