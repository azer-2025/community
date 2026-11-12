"""心理陪伴（D-134）：倾诉（关键词直接判高风险、不调模型；模型判高风险也给热线）、量表计分分级、
PHQ-9 第 9 题按高风险、转专业咨询师、只本人可见、一键删除。模型换成假的。"""

import json

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.rules import mind as rules
from app.security import create_resident_token
from app.services import mind as service


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    with SessionLocal() as db:
        building = Building(name="心理测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        db.add_all([a, b])
        db.flush()
        rows = {
            "me": Resident(house=a, name="心理居民", phone="19977770001", relation="业主", activated=True),
            "family": Resident(house=a, name="心理家属", phone="19977770002", relation="家属", activated=True),
            "other": Resident(house=b, name="心理邻居", phone="19977770003", relation="业主", activated=True),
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
        self.risk = "none"
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict]) -> str:
        self.calls.append(messages)
        return json.dumps({"reply": "听起来你最近挺累的，愿意多说说吗？", "risk": self.risk}, ensure_ascii=False)


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(service, "complete", fake)
    return fake


def test_chat(c, people, model):
    me = people["me"]
    assert c.post("/api/mind/chat", json={"text": "hi"}).status_code == 401
    r = c.post("/api/mind/chat", json={"text": "最近压力很大"}, headers=auth(me)).json()
    assert r["risk"] == "none" and r["hotlines"] == [] and not r["refer"]
    assert r["turns"][1]["label"] == "AI 生成" and "共情" in model.calls[0][0]["content"]
    model.risk = "attention"
    r = c.post("/api/mind/chat", json={"text": "什么都不想做"}, headers=auth(me)).json()
    assert r["risk"] == "attention" and r["refer"] and r["hotlines"] == []
    assert c.post("/api/mind/chat", json={"text": " "}, headers=auth(me)).status_code == 400
    too_long = "累" * (rules.CHAT_TEXT_MAX + 1)
    assert c.post("/api/mind/chat", json={"text": too_long}, headers=auth(me)).status_code == 400


def test_risk_words_skip_model(c, people, model):
    calls = len(model.calls)
    r = c.post("/api/mind/chat", json={"text": "我真的 不想活 了"}, headers=auth(people["me"])).json()
    assert r["risk"] == "high" and len(model.calls) == calls  # 关键词命中，不等模型
    assert [h["phone"] for h in r["hotlines"]] == [p for _, p in rules.HOTLINES]
    assert "400-161-9995" in [h["phone"] for h in r["hotlines"]] and "120" in r["turns"][1]["text"]


def test_model_says_high(c, people, model):
    model.risk = "high"
    r = c.post("/api/mind/chat", json={"text": "我觉得一切都没有意义"}, headers=auth(people["me"])).json()
    assert r["risk"] == "high" and r["hotlines"] and "心理援助热线" in r["turns"][1]["text"]


def test_score_rules():
    assert service.score("phq9", [0] * 9) == (0, "无或极轻微", False)
    assert service.score("phq9", [1] * 9) == (9, "轻度", True)  # 第 9 题选了「好几天」
    assert service.score("phq9", [2, 2, 2, 2, 2, 0, 0, 0, 0]) == (10, "中度", False)
    assert service.score("phq9", [2] * 8 + [0]) == (16, "中重度", False)
    assert service.score("phq9", [3] * 9) == (27, "重度", True)
    assert service.score("gad7", [1, 1, 1, 1, 1, 0, 0]) == (5, "轻度", False)
    assert service.score("gad7", [3] * 5 + [0, 0]) == (15, "重度", False)


def test_tests(c, people):
    me = people["me"]
    r = c.post("/api/mind/tests", json={"scale": "gad7", "answers": [2] * 7}, headers=auth(me)).json()
    assert r["score"] == 14 and r["level"] == "中度" and r["advice"] == rules.ADVICE["中度"] and not r["refer"]
    r = c.post("/api/mind/tests", json={"scale": "phq9", "answers": [0] * 8 + [1]}, headers=auth(me)).json()
    assert r["high_risk"] and r["refer"] and r["hotlines"]
    assert c.post("/api/mind/tests", json={"scale": "phq9", "answers": [0] * 8}, headers=auth(me)).status_code == 400
    assert c.post("/api/mind/tests", json={"scale": "phq9", "answers": [4] * 9}, headers=auth(me)).status_code == 400
    assert c.post("/api/mind/tests", json={"scale": "xx", "answers": []}, headers=auth(me)).status_code == 404
    assert c.get(f"/api/mind/tests/{r['id']}", headers=auth(people["family"])).status_code == 404
    assert c.get(f"/api/mind/tests/{r['id']}", headers=auth(me)).json()["score"] == 1
    meta = c.get("/api/mind/meta", headers=auth(me)).json()
    assert [len(s["questions"]) for s in meta["scales"]] == [9, 7] and meta["options"] == list(rules.OPTIONS)


def test_referral(c, people):
    me = people["me"]
    body = {"source": "chat", "phone": "19977770001", "prefer": "工作日晚上"}
    r = c.post("/api/mind/referrals", json=body, headers=auth(me))
    assert r.status_code == 200 and r.json()["status_name"] == "待联系"
    assert c.post("/api/mind/referrals", json=body, headers=auth(me)).status_code == 409
    bad = {**body, "phone": "abc"}
    assert c.post("/api/mind/referrals", json=bad, headers=auth(people["other"])).status_code == 400
    assert c.get("/api/mind/referrals", headers=auth(people["other"])).json() == []


def test_only_me_and_delete(c, people, model):
    me, family = people["me"], people["family"]
    assert c.get("/api/mind/turns", headers=auth(family)).json() == []  # 同户家属也看不到
    assert c.get("/api/mind/tests", headers=auth(family)).json() == []
    assert c.get("/api/mind/turns", headers=auth(me)).json()
    assert c.delete("/api/mind/records", headers=auth(me)).status_code == 204
    assert c.get("/api/mind/turns", headers=auth(me)).json() == []
    assert c.get("/api/mind/tests", headers=auth(me)).json() == []
    assert len(c.get("/api/mind/referrals", headers=auth(me)).json()) == 1  # 转介留着
    home = c.get("/api/mind/home", headers=auth(me)).json()
    assert home["talks"] == 0 and home["last_test"] is None and home["referral"]
