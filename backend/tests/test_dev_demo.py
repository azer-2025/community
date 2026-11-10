"""居民端演示页的开发接口（dev_demo）：演示登录、首页数据、报修建单只进自己房屋、本户工单。"""

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.tickets import Ticket
from app.security import create_resident_token


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def tokens(c) -> dict[str, str]:
    with SessionLocal() as db:
        building = Building(name="演示接口测试楼")
        db.add(building)
        db.flush()
        house_a, house_b = (
            House(building=building, unit="1", room="0101"),
            House(building=building, unit="1", room="0102"),
        )
        db.add_all([house_a, house_b])
        db.flush()
        a = Resident(name="甲演示", phone="19900091001", relation="业主", activated=True, house_id=house_a.id)
        b = Resident(name="乙演示", phone="19900091002", relation="业主", activated=True, house_id=house_b.id)
        db.add_all([a, b])
        db.commit()
        return {
            "a": create_resident_token(a.id, house_a.id),
            "b": create_resident_token(b.id, house_b.id),
        }


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_demo_login_uses_seeded_resident(c):
    r = c.get("/api/dev/demo-login")
    assert r.status_code == 200
    assert "hys-resident-token" in r.text and "/r/demo/" in r.text


def test_home_needs_resident(c, tokens):
    assert c.get("/api/dev/demo/home").status_code == 401
    r = c.get("/api/dev/demo/home", headers=auth(tokens["a"]))
    assert r.status_code == 200
    data = r.json()
    assert data["name"] == "甲演示" and data["house"] == "演示接口测试楼1单元0101"
    assert data["open_tickets"] == 0
    assert data["album"] == {"photos": 0, "members": ["甲演示"], "recent": []}, "还没传过照片"


def test_new_ticket_goes_to_own_house_only(c, tokens):
    body = {"category": "管道漏水", "urgency": "urgent", "title": "卫生间吊顶漏水", "description": "接缝在滴水"}
    r = c.post("/api/dev/demo/tickets", json=body, headers=auth(tokens["a"]))
    assert r.status_code == 201, r.text
    ticket = r.json()
    assert ticket["source"] == "ai" and ticket["status"] == "pending" and ticket["resident"] == "甲演示"
    with SessionLocal() as db:
        assert db.get(Ticket, ticket["id"]).house.label == "演示接口测试楼1单元0101"

    mine = c.get("/api/dev/demo/tickets", headers=auth(tokens["a"])).json()
    assert [t["id"] for t in mine["items"]] == [ticket["id"]]
    assert mine["status_labels"]["pending"] == "待派单"
    assert c.get("/api/dev/demo/tickets", headers=auth(tokens["b"])).json()["items"] == []
    assert c.get("/api/dev/demo/home", headers=auth(tokens["a"])).json()["open_tickets"] == 1


def test_new_ticket_rules_still_apply(c, tokens):
    body = {"category": "修飞机", "urgency": "urgent", "title": "卫生间吊顶漏水"}
    r = c.post("/api/dev/demo/tickets", json=body, headers=auth(tokens["a"]))
    assert r.status_code == 400 and "报修分类只能是" in r.json()["detail"]
