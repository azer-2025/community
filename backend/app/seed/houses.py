"""1 栋楼 2 个单元 100 户及居民（房屋与居民档案，B）。"""

import random
from datetime import datetime

from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ._common import person_name, phone

REQUIRES: tuple[str, ...] = ()


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    building = Building(name="1栋")
    db.add(building)
    for unit in ("1", "2"):
        for floor in range(1, 26):
            for room in ("01", "02"):
                house = House(
                    building=building, unit=unit, room=f"{floor:02d}{room}", area=rng.choice([78.5, 89.2, 105.6, 126.3])
                )
                for i in range(rng.choice([1, 1, 2, 2, 3])):
                    house.residents.append(
                        Resident(
                            name=person_name(rng),
                            phone=phone(rng),
                            relation="业主" if i == 0 else rng.choice(["家属", "家属", "租户"]),
                            activated=rng.random() < 0.22,
                        )
                    )
                db.add(house)
