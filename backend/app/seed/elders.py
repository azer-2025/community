"""10 位老人与家属联系人（老人档案与授权，B）。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.elders import Elder, FamilyContact
from ..models.houses import House
from ..timeutil import cn_today
from ._common import SURNAMES, person_name, phone

REQUIRES = ("houses",)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    houses = db.scalars(select(House).order_by(House.id)).all()
    # 老人与家属
    elder_houses = rng.sample(houses, 10)
    elders = []
    notes = ["高血压，长期服药", "糖尿病", "腿脚不便，使用助行器", "轻度听力下降", "心脏支架术后", ""]
    for i, house in enumerate(elder_houses):
        e = Elder(
            house=house,
            name=rng.choice(SURNAMES) + rng.choice(["秀兰", "桂芳", "德明", "国华", "淑珍", "建国", "玉梅", "长根"]),
            age=rng.randint(68, 91),
            phone=phone(rng),
            lives_alone=i < 4,
            device_id=f"SOS-{1001 + i}",
            checkin_time=rng.choice(["08:30", "09:00", "09:30"]),
            last_checkin=cn_today() if rng.random() < 0.8 else cn_today() - timedelta(days=1),
            consent_at=now - timedelta(days=rng.randint(1, 10)) if i < 9 else None,
            health_consent=i < 7,
        )
        e.health_note = rng.choice(notes) if e.health_consent else ""
        e.contacts = [
            FamilyContact(name=person_name(rng), phone=phone(rng), relation=rel, priority=p + 1)
            for p, rel in enumerate(rng.sample(["儿子", "女儿", "儿媳", "女婿", "孙子"], 2))
        ]
        elders.append(e)
    # 前 6 位老人本人也在居民档案里（D-208）：这户最早登记的居民就是老人本人，姓名、电话照台账
    for e in elders[:6]:
        me = min(e.house.residents, key=lambda r: r.id)
        e.name, e.phone, e.resident = me.name, me.phone, me
    db.add_all(elders)
    db.flush()
