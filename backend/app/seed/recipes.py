"""营养菜谱演示数据（D-131）：演示登录的居民这一户登记了几位家人（爷爷高血压、奶奶糖尿病、孩子对虾过敏）和冰箱里的食材；
一周菜谱要点了才让大模型排，不预先灌。
"""

import random
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.recipes import RecipeFridge, RecipeMember
from ..services import household

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"

MEMBERS = [
    ("爷爷", ["hypertension", "elder"], ""),
    ("奶奶", ["diabetes", "elder"], ""),
    ("我", [], ""),
    ("小宝", ["child"], "虾"),
]
FRIDGE = [
    ("西红柿", "4 个"),
    ("鸡蛋", "10 个"),
    ("上海青", "一把"),
    ("嫩豆腐", "一盒"),
    ("猪里脊", "半斤"),
    ("胡萝卜", "2 根"),
    ("牛奶", "2 盒"),
    ("莲藕", "一节"),
]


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
    group = household.group_of(demo)
    for name, conditions, allergies in MEMBERS:
        db.add(
            RecipeMember(
                house_id=demo.house_id,
                house_group=group,
                name=name,
                conditions=conditions,
                allergies=allergies,
                created_by=demo.id,
            )
        )
    for name, amount in FRIDGE:
        db.add(RecipeFridge(house_id=demo.house_id, house_group=group, name=name, amount=amount, created_by=demo.id))
