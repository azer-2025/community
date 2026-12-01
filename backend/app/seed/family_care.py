"""本地演练身份；已有开发库可运行 python -m app.seed.family_care。"""

import os
import random
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.elders import Elder, FamilyContact
from ..models.houses import Building, House, Resident
from ..models.staff import Staff
from ..rules import family_care as rules
from ..rules.staff import PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH
from ..security import hash_password
from ..services.family_care import enabled
from ..timeutil import utcnow

REQUIRES = ("houses", "elders", "staff")
HOMES = {
    890001: (rules.DEMO_BUILDING_ID, "101"),
    890002: (rules.DEMO_BUILDING_ID, "102"),
    890003: (rules.DEMO_FAMILY_BUILDING_ID, "201"),
    890004: (rules.DEMO_FAMILY_BUILDING_ID, "202"),
    890006: (rules.DEMO_FAMILY_BUILDING_ID, "203"),
}
PEOPLE = (
    (890001, 890001, "演练 · 林奶奶", "业主"),
    (890002, 890002, "演练 · 周爷爷", "业主"),
    (890003, 890003, "演练 · 小林", "业主"),
    (890004, 890004, "演练 · 小周", "业主"),
    (890005, 890001, "演练 · 同房租户", "租户"),
    (890006, 890006, "演练 · 未授权居民", "业主"),
)
CONTACTS = {890001: (890003, 890004, 890005), 890002: (890003, 890004)}


def phone(resident_id: int) -> str:
    # 虚构联络号。演练值班可以核对显示，但号码不能用于发短信或拨号。
    return f"演练-{resident_id % 100:04d}"


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    if not enabled():
        return
    staff = db.scalar(select(Staff).where(Staff.username == rules.DEMO_STAFF))
    if staff is None:
        password = os.getenv("FAMILY_CARE_DEMO_PASSWORD", "")
        if not PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH:
            raise RuntimeError("请用 FAMILY_CARE_DEMO_PASSWORD 设置独立演练值班员密码")
        db.add(Staff(username=rules.DEMO_STAFF, name="演练值班员", role="duty", password_hash=hash_password(password)))

    for building_id, name in (
        (rules.DEMO_BUILDING_ID, "家庭守护演练楼"),
        (rules.DEMO_FAMILY_BUILDING_ID, "家庭守护家属演练楼"),
    ):
        row = db.get(Building, building_id)
        if row is None:
            db.add(Building(id=building_id, name=name))
        elif row.name != name:
            raise RuntimeError("演练楼编号已被其他数据使用")
    db.flush()

    for house_id, (building_id, room) in HOMES.items():
        row = db.get(House, house_id)
        if row is None:
            db.add(House(id=house_id, building_id=building_id, unit="1", room=room))
        elif (row.building_id, row.room) != (building_id, room):
            raise RuntimeError("演练房屋编号已被其他数据使用")
    db.flush()

    for resident_id, house_id, name, relation in PEOPLE:
        row = db.get(Resident, resident_id)
        if row is None:
            db.add(
                Resident(
                    id=resident_id,
                    house_id=house_id,
                    name=name,
                    relation=relation,
                    phone=phone(resident_id),
                    activated=True,
                )
            )
        elif row.phone != phone(resident_id):
            raise RuntimeError("演练居民编号已被其他数据使用")
    db.flush()

    for elder_id, contacts in CONTACTS.items():
        elder = db.get(Elder, elder_id)
        if elder is not None:
            if elder.resident_id != elder_id:
                raise RuntimeError("演练老人编号已被其他数据使用")
            continue
        resident = db.get(Resident, elder_id)
        elder = Elder(id=elder_id, house_id=resident.house_id, resident_id=elder_id, name=resident.name, age=70)
        elder.contacts.extend(
            FamilyContact(
                name=db.get(Resident, contact_id).name, phone=phone(contact_id), relation="子女", priority=index
            )
            for index, contact_id in enumerate(contacts, 1)
        )
        db.add(elder)
    db.flush()


if __name__ == "__main__":
    from ..db import SessionLocal

    if not enabled():
        raise SystemExit("初始化演练请先设置 DEV_MODE=1 和 FAMILY_CARE_DEMO=1")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
    print("家庭守护演练身份已就位。老人 890001 / 890002，家属 890003 / 890004，值班员 care-demo-duty")
