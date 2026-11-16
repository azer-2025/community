"""法律咨询（D-134）：选场景问答（初步意见、依据、下一步、仅供参考）、说到人身安全提示 110、文书起草、
约社区律师（坐班日、一个时段一位、一人同时一个预约、取消）；别人的咨询、文书、预约看不到。模型换成假的。"""

import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.rules import legal as rules
from app.security import create_resident_token
from app.services import legal as service
from app.timeutil import cn_today


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    with SessionLocal() as db:
        building = Building(name="法律测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        db.add_all([a, b])
        db.flush()
        rows = {
            "me": Resident(house=a, name="法律居民", phone="19988880001", relation="业主", activated=True),
            "other": Resident(house=b, name="法律邻居", phone="19988880002", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


class FakeModel:
    def __init__(self):
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict]) -> str:
        self.calls.append(messages)
        if "起草" in messages[0]["content"]:
            return "```\n借条\n\n今借到……\n```"
        return json.dumps(
            {
                "opinion": "房东不能无故扣押金。",
                "laws": ["《中华人民共和国民法典》第七百二十二条", ""],
                "steps": ["保留交接照片", "书面协商"],
            },
            ensure_ascii=False,
        )


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(service, "complete", fake)
    return fake


def test_ask_and_follow_up(c, people, model):
    me = people["me"]
    assert c.post("/api/legal/ask", json={"scene": "rent", "question": "押金"}).status_code == 401
    r = c.post("/api/legal/ask", json={"scene": "rent", "question": "房东扣了押金不退"}, headers=auth(me))
    assert r.status_code == 200, r.text
    case = r.json()
    assert case["scene_name"] == "租房" and case["title"] == "房东扣了押金不退"
    ai = case["turns"][1]
    assert ai["disclaimer"] == rules.DISCLAIMER and ai["label"] == "AI 生成"
    assert ai["laws"] == ["《中华人民共和国民法典》第七百二十二条"] and ai["steps"] == ["保留交接照片", "书面协商"]
    assert "租房" in model.calls[0][0]["content"]
    r = c.post("/api/legal/ask", json={"question": "那我怎么要回来", "case_id": case["id"]}, headers=auth(me)).json()
    assert len(r["turns"]) == 4 and r["count"] == 2
    assert [m["content"] for m in model.calls[1][1:3]] == ["房东扣了押金不退", "房东不能无故扣押金。"]
    # 别人看不到、接着问不了
    assert c.get(f"/api/legal/cases/{case['id']}", headers=auth(people["other"])).status_code == 404
    body = {"question": "我也问", "case_id": case["id"]}
    assert c.post("/api/legal/ask", json=body, headers=auth(people["other"])).status_code == 404
    assert c.get("/api/legal/cases", headers=auth(people["other"])).json() == []
    # 校验
    assert c.post("/api/legal/ask", json={"scene": "xx", "question": "问"}, headers=auth(me)).status_code == 400
    assert c.post("/api/legal/ask", json={"scene": "rent", "question": " "}, headers=auth(me)).status_code == 400


def test_urgent(c, people, model):
    r = c.post("/api/legal/ask", json={"scene": "family", "question": "老公家暴怎么办"}, headers=auth(people["me"]))
    ai = r.json()["turns"][1]
    assert ai["urgent"] and ai["urgent_phone"] == "110" and "110" in ai["steps"][0]


def test_docs(c, people, model):
    me = people["me"]
    fields = {"lender": "张三", "borrower": "李四", "amount": "5000", "repay_date": "2027-01-01", "interest": "无"}
    r = c.post("/api/legal/docs", json={"template": "iou", "fields": fields}, headers=auth(me))
    assert r.status_code == 200, r.text
    doc = r.json()
    assert doc["name"] == "借条" and doc["text"].startswith("借条") and "```" not in doc["text"]
    assert doc["text"].endswith(service.AI_DOC_NOTE) and "张三" in model.calls[-1][0]["content"]
    missing = {**fields, "interest": " "}
    r = c.post("/api/legal/docs", json={"template": "iou", "fields": missing}, headers=auth(me))
    assert r.status_code == 400 and "利息约定" in r.json()["message"]
    assert c.post("/api/legal/docs", json={"template": "xx", "fields": {}}, headers=auth(me)).status_code == 404
    assert c.get(f"/api/legal/docs/{doc['id']}", headers=auth(people["other"])).status_code == 404
    assert [d["id"] for d in c.get("/api/legal/docs", headers=auth(me)).json()] == [doc["id"]]
    assert c.delete(f"/api/legal/docs/{doc['id']}", headers=auth(me)).status_code == 204


def test_booking(c, people):
    me, other = people["me"], people["other"]
    days = c.get("/api/legal/slots", headers=auth(me)).json()
    assert days and all(d["weekday"] in ("二", "四") for d in days)
    day = days[-1]["day"]
    body = {"scene": "labor", "day": day, "slot": rules.LAWYER_SLOTS[0], "phone": "19988880001"}
    r = c.post("/api/legal/bookings", json=body, headers=auth(me))
    assert r.status_code == 200 and r.json()["status_name"] == "已预约" and r.json()["place"] == rules.LAWYER_PLACE
    booking = r.json()
    assert c.post("/api/legal/bookings", json=body, headers=auth(me)).status_code == 409  # 一人同时一个
    assert c.post("/api/legal/bookings", json={**body, "phone": "19988880002"}, headers=auth(other)).status_code == 409
    slots = next(d for d in c.get("/api/legal/slots", headers=auth(other)).json() if d["day"] == day)["slots"]
    assert [s["free"] for s in slots] == [False, True, True]
    # 不坐班的日子、不对的时段、不对的电话
    monday = cn_today() + timedelta(days=(0 - cn_today().weekday()) % 7 or 7)
    for wrong in ({"day": monday.isoformat()}, {"slot": "09:00-10:00"}, {"phone": "123"}):
        bad = {**body, "slot": rules.LAWYER_SLOTS[1], **wrong}
        assert c.post("/api/legal/bookings", json=bad, headers=auth(other)).status_code == 400
    assert c.post(f"/api/legal/bookings/{booking['id']}/cancel", headers=auth(other)).status_code == 404
    assert c.post(f"/api/legal/bookings/{booking['id']}/cancel", headers=auth(me)).json()["status"] == "cancelled"
    assert c.post(f"/api/legal/bookings/{booking['id']}/cancel", headers=auth(me)).status_code == 409
    assert c.post("/api/legal/bookings", json={**body, "phone": "19988880002"}, headers=auth(other)).status_code == 200
