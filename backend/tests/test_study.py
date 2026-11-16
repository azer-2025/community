from sqlalchemy import select

from app.db import SessionLocal
from app.models.houses import Building, House, Resident
from app.models.study import ChildGuardian, ChildProfile
from app.timeutil import utcnow


def test_deleting_child_profile_deletes_guardians():
    """家长删除儿童档案后，档案下的数据一起删除（docs/rules/children.md「数据保存」）。"""
    with SessionLocal() as db:
        house = House(building=Building(name="儿童档案删除测试楼"), unit="1", room="0101")
        parent = Resident(house=house, name="档案家长", phone="19933331001", relation="业主", activated=True)
        db.add_all([house, parent])
        db.flush()
        child = ChildProfile(house_id=house.id, nickname="小雨", grade="三年级", consent_at=utcnow())
        child.guardians.append(ChildGuardian(resident_id=parent.id))
        db.add(child)
        db.commit()
        child_id = child.id
        assert db.scalars(select(ChildGuardian).where(ChildGuardian.child_id == child_id)).all()

        db.delete(child)
        db.commit()
        assert not db.scalars(select(ChildGuardian).where(ChildGuardian.child_id == child_id)).all()
