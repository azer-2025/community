"""给联调居民补用药提醒演示数据。

已有开发库运行：``python -m app.seed.medication_demo``。只处理 900001，已有同意记录时跳过。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.medication import MedicationConsent, MedicationProfile
from ..rules import medication as rules
from ..timeutil import utcnow
from .medication import DEMO_MEDS, add_meds, history

REQUIRES: tuple[str, ...] = ("houses", "medication")


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    resident = db.get(Resident, 900001)
    if resident is None or not resident.activated:
        return
    if db.scalar(select(MedicationConsent.id).where(MedicationConsent.resident_id == resident.id)):
        return
    db.add(
        MedicationConsent(
            resident_id=resident.id,
            version=rules.CONSENT_VERSION,
            agreed_at=now - timedelta(days=30),
        )
    )
    db.add(MedicationProfile(resident_id=resident.id, gender="female", call_name="张阿姨"))
    meds = add_meds(db, resident, DEMO_MEDS, now)
    history(db, rng, resident, meds, now, miss_last=False)


if __name__ == "__main__":
    from ..config import DEV_MODE
    from ..db import SessionLocal

    if not DEV_MODE:
        raise SystemExit("仅可在开发环境生成演示数据")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
    print("联调居民用药提醒演示数据已就位")
