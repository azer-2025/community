"""邻里闲置、证件照、家族回忆录测试共用（D-132）：新建几户居民、像手机一样传一张照片。对象存储换成字典（community_fixtures）。"""

from community_fixtures import FILES, jpeg
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.security import create_resident_token

_seq = iter(range(1, 10000))


def new_house(prefix: str, *relations: str) -> list[Resident]:
    """一套新房子，里面按 relations 建几位已绑定的居民（业主、家属、租户）。"""
    n = next(_seq)
    with TestClient(app), SessionLocal() as db:
        b = db.query(Building).filter_by(name=f"{prefix}楼").first() or Building(name=f"{prefix}楼")
        house = House(building=b, unit="1", room=f"{n:04d}")
        people = [
            Resident(house=house, name=f"{prefix}{i}号", phone=f"1366{n:03d}{i:04d}", relation=rel, activated=True)
            for i, rel in enumerate(relations or ("业主",))
        ]
        db.add_all([house, *people])
        db.commit()
        for p in people:
            db.refresh(p)
            db.expunge(p)
        return people


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def upload(c, who: Resident, data: bytes | None = None) -> int:
    """居民端统一的拍照组件：申请直传（报修照片桶）→ 直传 → 确认，返回 file_id。"""
    data = data or jpeg()
    body = {"service": "tickets", "filename": "IMG.jpg", "content_type": "image/jpeg", "size": len(data)}
    r = c.post("/api/resident/uploads", json=body, headers=auth(who))
    assert r.status_code == 200, r.text
    FILES[r.json()["upload"]["fields"]["key"]] = data
    done = c.post(f"/api/resident/uploads/{r.json()['file_id']}/complete", headers=auth(who))
    assert done.status_code == 200, done.text
    return r.json()["file_id"]
