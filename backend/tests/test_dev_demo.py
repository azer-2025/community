"""居民端演示页的开发接口（dev_demo）：演示登录、首页数据、报修建单只进自己房屋、本户工单。"""

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.parcels import Parcel
from app.models.policy import Policy, PolicyCondition
from app.models.tickets import Ticket
from app.security import create_resident_token
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def tokens(c) -> dict:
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
            "houses": (house_a.id, house_b.id),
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
    assert data["phone"] == "199****1001", "设置页显示手机号，中间打码"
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


def test_parcels_own_house_waiting_and_recent(c, tokens):
    a, b = tokens["houses"]
    now = utcnow()
    # 入库时间都放在前几天：测试库是各文件共用的，今天入库的会算进驿站「今日」统计（test_parcels）
    earlier = now - timedelta(days=1)
    with SessionLocal() as db:
        db.add_all(
            [
                Parcel(
                    tracking_no="DEMOT0001",
                    carrier="顺丰",
                    phone_tail="1001",
                    house_id=a,
                    pickup_code="A1-1",
                    in_at=earlier,
                ),
                Parcel(
                    tracking_no="DEMOT0002",
                    carrier="中通",
                    phone_tail="1001",
                    house_id=a,
                    pickup_code="A1-2",
                    status="picked",
                    in_at=now - timedelta(days=2),
                    out_at=now - timedelta(days=1),
                ),
                Parcel(
                    tracking_no="DEMOT0003",
                    carrier="圆通",
                    phone_tail="1001",
                    house_id=a,
                    pickup_code="A1-3",
                    status="picked",
                    in_at=now - timedelta(days=20),
                    out_at=now - timedelta(days=19),
                ),
                Parcel(
                    tracking_no="DEMOT0004",
                    carrier="韵达",
                    phone_tail="1002",
                    house_id=b,
                    pickup_code="B1-1",
                    in_at=earlier,
                ),
            ]
        )
        db.commit()
    items = c.get("/api/dev/demo/parcels", headers=auth(tokens["a"])).json()["items"]
    assert [(p["pickup_code"], p["status"]) for p in items] == [("A1-1", "waiting"), ("A1-2", "picked")], (
        "只有本户的：待取的、近 7 天取走的"
    )
    assert items[0]["tracking_tail"] == "0001"


def _policy(code: str, audience: str, status: str) -> Policy:
    p = Policy(
        code=code,
        name=f"测试政策{code}",
        audience=audience,
        topic="补贴",
        summary="一句话",
        eligibility="原文",
        benefit="每月 100 元",
        effective_from=date(2026, 1, 1),
        region="汉阳区",
        issuer="汉阳区民政局",
        source="S01",
        url="https://example.com",
        validity="现行有效",
        compiled_by="乙",
        compiled_on=date(2026, 11, 1),
        status=status,
    )
    p.conditions.append(PolicyCondition(field="年龄", op="≥", value="80"))
    return p


def test_policies_resident_published_and_reviewing(c, tokens):
    with SessionLocal() as db:
        db.add_all(
            [
                _policy("R9901", "居民", "上架"),
                _policy("R9902", "居民", "待核对"),
                _policy("R9903", "居民", "草稿"),
                _policy("E9901", "企业", "上架"),
            ]
        )
        db.commit()
    assert c.get("/api/dev/demo/policies").status_code == 401
    items = c.get("/api/dev/demo/policies", headers=auth(tokens["a"])).json()["items"]
    mine = [(p["code"], p["status"]) for p in items if p["code"].startswith(("R99", "E99"))]
    assert mine == [("R9901", "上架"), ("R9902", "待核对")], "居民政策：上架的和待核对的，不给草稿和企业政策"
    r9901 = next(p for p in items if p["code"] == "R9901")  # 演示数据里另有首批政策（D-231），不能拿第一条
    assert r9901["condition_rows"][0] == {"group_no": "", "field": "年龄", "op": "≥", "value": "80", "note": ""}
