import json
from datetime import timedelta

import pytest
from points_kit import ConfirmingClient as TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.models.staff import Staff
from app.models.study import ChildGuardian, ChildProfile
from app.routers import learning_plan as learning_router
from app.security import create_resident_token, create_token, hash_password
from app.timeutil import cn_today, utcnow


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people() -> dict:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="家庭服务测试楼")
        db.add(building)
        db.flush()
        mine, other = House(building=building, unit="1", room="0701"), House(building=building, unit="1", room="0702")
        owner = Resident(house=mine, name="服务业主", phone="1981090001", relation="业主", activated=True)
        neighbor = Resident(house=other, name="服务邻居", phone="1981090002", relation="业主", activated=True)
        db.add_all([mine, other, owner, neighbor])
        db.flush()
        child = ChildProfile(
            house_id=mine.id,
            nickname="小满",
            grade="四年级",
            daily_minutes=60,
            consent_at=utcnow(),
            guardians=[ChildGuardian(resident_id=owner.id)],
        )
        staff = Staff(
            username="complaint_manager",
            name="物业管家",
            role="manager",
            password_hash=hash_password("x" * 10),
        )
        db.add_all([child, staff])
        db.commit()
        out = {"owner": owner, "neighbor": neighbor, "child": child, "staff": staff}
        for key in ("owner", "neighbor", "child", "staff"):
            db.refresh(out[key])
        db.expunge_all()
        return out


def resident_auth(row: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(row.id, row.house_id)}"}


def test_complaint_resident_and_property_closed_loop(c, people):
    owner = resident_auth(people["owner"])
    body = {
        "kind": "complaint",
        "category": "cleaning",
        "title": "楼道杂物清理",
        "content": "三楼转角堆了纸箱，希望物业安排清理。",
        "request_key": "qa-case",
    }
    created = c.post("/api/complaints", json=body, headers=owner)
    assert created.status_code == 201, created.text
    case = created.json()
    assert case["no"].startswith("TS") and case["status"] == "submitted"
    replay = c.post("/api/complaints", json=body | {"title": "重复内容"}, headers=owner)
    assert replay.status_code == 201 and replay.json()["id"] == case["id"]
    assert len(c.get("/api/complaints", headers=owner).json()["items"]) == 1
    other = resident_auth(people["neighbor"])
    assert c.get("/api/complaints", headers=other).json()["items"] == []
    assert c.get(f"/api/complaints/case/{case['id']}", headers=other).status_code == 404

    staff = {"Authorization": f"Bearer {create_token(people['staff'].id, people['staff'].token_version)}"}
    listing = c.get("/api/complaints/staff", headers=staff)
    assert listing.status_code == 200
    staff_case = listing.json()["items"][0]
    assert staff_case["id"] == case["id"]
    assert staff_case["resident"] == people["owner"].name
    assert staff_case["house"].endswith("1单元0701")
    assert listing.json()["transitions"]["processing"] == ["replied", "closed"]
    processing = c.post(
        f"/api/complaints/staff/{case['id']}/reply",
        json={"status": "processing", "note": "保洁已到场查看"},
        headers=staff,
    )
    assert processing.status_code == 200 and processing.json()["status_name"] == "处理中"
    replied = c.post(
        f"/api/complaints/staff/{case['id']}/reply",
        json={"status": "replied", "note": "纸箱已清理，后续会加强巡查。"},
        headers=staff,
    )
    assert replied.status_code == 200, replied.text
    assert replied.json()["reply"].startswith("纸箱已清理")
    assert replied.json()["reply_by"] == people["staff"].name
    assert [event["status"] for event in replied.json()["events"]] == ["submitted", "processing", "replied"]
    resident_detail = c.get(f"/api/complaints/case/{case['id']}", headers=owner).json()
    assert resident_detail["status"] == "replied" and resident_detail["reply"].startswith("纸箱已清理")
    with SessionLocal() as db:
        assert db.scalar(
            select(NotifyMessage).where(
                NotifyMessage.biz == "complaint",
                NotifyMessage.target_id == people["owner"].id,
            )
        )
    assert (
        c.post(
            f"/api/complaints/staff/{case['id']}/reply",
            json={"status": "processing", "note": "倒回状态"},
            headers=staff,
        ).status_code
        == 400
    )


def test_health_archive_is_private_and_computes_bmi(c, people):
    owner = resident_auth(people["owner"])
    assert c.get("/api/health-archive", headers=owner).json()["archive"] is None
    saved = c.put(
        "/api/health-archive",
        json={
            "birth_date": "1962-03-08",
            "sex": "female",
            "height_cm": 160,
            "weight_kg": 55,
            "blood_type": "A",
            "allergies": "青霉素",
            "conditions": "高血压",
            "medications": "氨氯地平",
            "emergency_contact": "女儿 13900000000",
            "note": "复诊时带好血压记录",
        },
        headers=owner,
    )
    assert saved.status_code == 200, saved.text
    archive = saved.json()["archive"]
    assert archive["bmi"] == 21.5 and archive["sex_name"] == "女" and archive["blood_type_name"] == "A"
    assert c.get("/api/health-archive", headers=owner).json()["archive"] == archive
    assert c.get("/api/health-archive", headers=resident_auth(people["neighbor"])).json()["archive"] is None
    assert (
        c.put(
            "/api/health-archive",
            json={"height_cm": 10, "blood_type": "A"},
            headers=owner,
        ).status_code
        == 400
    )
    assert (
        c.put(
            "/api/health-archive",
            json={"birth_date": "2030-01-01", "blood_type": "A"},
            headers=owner,
        ).status_code
        == 400
    )


def test_learning_plan_generate_edit_and_guardian_scope(c, people, monkeypatch):
    owner = resident_auth(people["owner"])
    asked = []

    async def fake(messages, tools):
        asked.append(messages)
        return {
            "content": json.dumps(
                {
                    "title": "英语提升四周计划",
                    "content": "第1周：复习单词。\n第2周：句型练习。\n第3周：阅读理解。\n第4周：复盘测试。",
                },
                ensure_ascii=False,
            )
        }

    monkeypatch.setattr(learning_router, "_complete", fake)
    generated = c.post(
        "/api/learning-plans/generate",
        json={
            "child_id": people["child"].id,
            "goal": "提高英语阅读",
            "deadline": (cn_today() + timedelta(days=28)).isoformat(),
            "daily_minutes": 40,
        },
        headers=owner,
    )
    assert generated.status_code == 201, generated.text
    plan = generated.json()
    assert plan["title"] == "英语提升四周计划" and plan["child_name"] == "小满"
    assert "四年级" in asked[0][1]["content"] and "40 分钟" in asked[0][1]["content"]
    listed = c.get("/api/learning-plans", headers=owner).json()["items"]
    assert [item["id"] for item in listed] == [plan["id"]]
    assert c.get("/api/learning-plans/children", headers=owner).json()[0]["nickname"] == "小满"

    updated = c.put(
        f"/api/learning-plans/{plan['id']}",
        json={
            "title": "英语阅读调整版",
            "content": "每天 20 分钟阅读，10 分钟复盘。",
            "deadline": (cn_today() + timedelta(days=21)).isoformat(),
            "daily_minutes": 30,
        },
        headers=owner,
    )
    assert updated.status_code == 200 and updated.json()["title"] == "英语阅读调整版"
    other = resident_auth(people["neighbor"])
    assert c.get("/api/learning-plans", headers=other).json()["items"] == []
    assert c.get(f"/api/learning-plans/{plan['id']}", headers=other).status_code == 404
    assert c.delete(f"/api/learning-plans/{plan['id']}", headers=other).status_code == 404
    assert c.delete(f"/api/learning-plans/{plan['id']}", headers=owner).status_code == 204
