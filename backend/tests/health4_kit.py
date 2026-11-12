"""慢病、报告解读、康复、健身测试共用（D-133）：一户人家和一位住在别处的授权家属、居民令牌。"""

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder, FamilyContact
from app.models.houses import Building, House, Resident
from app.security import create_resident_token
from app.timeutil import utcnow

_seq = iter(range(1, 10000))


def family(tag: str) -> dict[str, Resident]:
    """一套房：老人（业主，建了档案、签了授权书）、同住的儿子（家属）、租客（租户组）；
    另一套房：女儿（老人档案里登记的家属联系人，不同户）；再一套房：邻居（和谁都没关系）。"""
    n = next(_seq)
    with TestClient(app), SessionLocal() as db:
        building = Building(name=f"{tag}测试楼{n}")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0301"), House(building=building, unit="1", room="0302")
        c = House(building=building, unit="2", room="0101")
        db.add_all([a, b, c])
        db.flush()
        phone = f"199{n:04d}{len(tag):02d}"
        rows = {
            "elder": Resident(house=a, name=f"{tag}老人", phone=phone + "01", relation="业主", activated=True),
            "son": Resident(house=a, name=f"{tag}儿子", phone=phone + "02", relation="家属", activated=True),
            "tenant": Resident(house=a, name=f"{tag}租客", phone=phone + "03", relation="租户", activated=True),
            "daughter": Resident(house=b, name=f"{tag}女儿", phone=phone + "04", relation="业主", activated=True),
            "neighbor": Resident(house=c, name=f"{tag}邻居", phone=phone + "05", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        elder = Elder(house_id=a.id, resident_id=rows["elder"].id, name=rows["elder"].name, age=78, consent_at=utcnow())
        elder.contacts.append(FamilyContact(name="女儿", phone=rows["daughter"].phone, relation="子女", priority=1))
        elder.contacts.append(
            FamilyContact(name="外甥", phone=phone + "99", relation="亲属", priority=2)
        )  # 没绑定居民端
        db.add(elder)
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}
