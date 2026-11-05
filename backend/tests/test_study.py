from sqlalchemy import select

from app.db import SessionLocal
from app.models.houses import Resident
from app.models.study import ChildGuardian, ChildProfile
from app.timeutil import utcnow


def test_deleting_child_profile_deletes_guardians():
    """家长删除儿童档案后，档案下的数据一起删除（docs/rules/children.md「数据保存」）。"""
    with SessionLocal() as db:
        parent = db.scalars(select(Resident)).first()
        child = ChildProfile(house_id=parent.house_id, nickname="小雨", grade="三年级", consent_at=utcnow())
        child.guardians.append(ChildGuardian(resident_id=parent.id))
        db.add(child)
        db.commit()
        child_id = child.id
        assert db.scalars(select(ChildGuardian).where(ChildGuardian.child_id == child_id)).all()

        db.delete(child)
        db.commit()
        assert not db.scalars(select(ChildGuardian).where(ChildGuardian.child_id == child_id)).all()
