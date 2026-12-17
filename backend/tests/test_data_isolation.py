"""敏感数据跨用户隔离（2026-12-04）：别人的健康问诊一律当没有。

只在 HTTP 层验：拿 A 的会话 id 去查，B 必须 404（不是「看不见但存在」）。
造数直接写库，省掉同意、问诊这些前置流程。
"""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.health import HealthChat
from app.models.houses import Building, House, Resident
from app.security import create_resident_token

c = TestClient(app)


def _family(db, no: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "隔离测试楼"))
    if building is None:
        building = Building(name="隔离测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]  # 每个用例独立一套房，避免唯一约束撞车
    house = House(building_id=building.id, unit=1, room=f"{no}-{suffix}", area=89)
    db.add(house)
    db.flush()
    r = Resident(name=f"居民{no}", phone=f"139{suffix}0", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def _headers(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def two_families():
    with SessionLocal() as db:
        a = _family(db, "101")
        b = _family(db, "202")
        chat = HealthChat(
            resident_id=a.id,
            title="头晕",
            messages=[{"role": "user", "text": "我最近头晕"}],
            emergency="",
            shared=False,
        )
        db.add(chat)
        db.commit()
        return {"a": a, "b": b, "chat": chat.id}


def test_other_resident_cannot_read_health_chat(two_families):
    a, b, chat_id = two_families["a"], two_families["b"], two_families["chat"]
    assert c.get(f"/api/health/chats/{chat_id}", headers=_headers(a)).status_code == 200
    assert c.get(f"/api/health/chats/{chat_id}", headers=_headers(b)).status_code == 404


def test_other_resident_cannot_delete_health_chat(two_families):
    a, b, chat_id = two_families["a"], two_families["b"], two_families["chat"]
    assert c.delete(f"/api/health/chats/{chat_id}", headers=_headers(b)).status_code == 404
    # 删不掉，A 还能看到
    assert c.get(f"/api/health/chats/{chat_id}", headers=_headers(a)).status_code == 200
