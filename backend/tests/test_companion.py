"""老人陪伴（D-134）：陪伴聊天与情绪打标、连着低落告诉家属（只告诉一次）、语音识别、读报一天一份、
子女留言（文字和语音）、家属看情绪周报；别户、没授权的人看不到。模型、语音识别、对象存储一律换成假的。"""

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.companion import CompanionAlert, CompanionOpera
from app.models.elders import Elder, FamilyContact
from app.models.houses import Building, House, Resident
from app.models.notices import Notice
from app.rules import companion as rules
from app.security import create_resident_token
from app.services import companion as service
from app.services import notify
from app.storage import client as storage
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    """老人一套房（老人、同户女儿）；儿子住别处，是老人档案里授权的家属；另有一户不相干的居民。"""
    with SessionLocal() as db:
        building = Building(name="陪伴测试楼")
        db.add(building)
        db.flush()
        a = House(building=building, unit="1", room="0101")
        b = House(building=building, unit="1", room="0102")
        x = House(building=building, unit="1", room="0103")
        db.add_all([a, b, x])
        db.flush()
        rows = {
            "elder": Resident(house=a, name="陪伴奶奶", phone="19966660001", relation="业主", activated=True),
            "daughter": Resident(house=a, name="陪伴女儿", phone="19966660002", relation="家属", activated=True),
            "son": Resident(house=b, name="陪伴儿子", phone="19966660003", relation="业主", activated=True),
            "other": Resident(house=x, name="陪伴邻居", phone="19966660004", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        elder = Elder(house=a, resident_id=rows["elder"].id, name="陪伴奶奶", age=80, consent_at=utcnow())
        elder.contacts.append(FamilyContact(name="陪伴儿子", phone="19966660003", relation="子女"))
        db.add(elder)
        db.add(Notice(kind="notice", title="周六义诊", body="社区服务中心一楼量血压", published=True))
        db.add(CompanionOpera(title="《葛麻》", genre="楚剧", intro="湖北地方戏", link="https://example.com"))
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


class FakeModel:
    def __init__(self):
        self.mood = "calm"
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict]) -> str:
        self.calls.append(messages)
        if "读报" in messages[0]["content"]:
            return "早上好！社区周六有义诊。天凉了多穿衣服。"
        return json.dumps({"reply": "您说得对，今天过得怎么样？", "mood": self.mood}, ensure_ascii=False)


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(service, "complete", fake)
    return fake


def test_needs_login(c):
    assert c.get("/api/companion/home").status_code == 401
    assert c.post("/api/companion/chat", json={"text": "你好"}).status_code == 401


def test_chat_and_mood(c, people, model):
    elder = people["elder"]
    r = c.post("/api/companion/chat", json={"text": "今天天气不错"}, headers=auth(elder))
    assert r.status_code == 200, r.text
    mine, ai = r.json()["turns"]
    assert mine["role"] == "elder" and mine["mood"] == "calm" and mine["mood_name"] == "平稳"
    assert ai["role"] == "ai" and ai["label"] == "AI 生成" and ai["text"].startswith("您说得对")
    assert "陪伴奶奶" in model.calls[0][0]["content"]  # 系统提示词里带称呼
    # 第二句带上了上下文
    c.post("/api/companion/chat", json={"text": "吃了饺子"}, headers=auth(elder))
    assert [m["content"] for m in model.calls[1][1:3]] == ["今天天气不错", "您说得对，今天过得怎么样？"]
    turns = c.get("/api/companion/turns", headers=auth(elder)).json()
    assert [t["text"] for t in turns][-2:] == ["吃了饺子", "您说得对，今天过得怎么样？"]
    # 别人看不到老人的聊天
    assert c.get("/api/companion/turns", headers=auth(people["daughter"])).json() == []
    # 校验
    assert c.post("/api/companion/chat", json={"text": "  "}, headers=auth(elder)).status_code == 400
    long = "啊" * (rules.CHAT_TEXT_MAX + 1)
    assert c.post("/api/companion/chat", json={"text": long}, headers=auth(elder)).status_code == 400


def test_model_not_json(c, people, monkeypatch):
    async def plain(messages):
        return "好呀，您慢慢说。"

    monkeypatch.setattr(service, "complete", plain)
    r = c.post("/api/companion/chat", json={"text": "随便聊聊"}, headers=auth(people["other"])).json()
    assert r["turns"][1]["text"] == "好呀，您慢慢说。" and r["turns"][0]["mood"] == "calm"


def test_low_streak_tells_family_once(c, people, model):
    elder, daughter, son = people["elder"], people["daughter"], people["son"]
    model.mood = "lonely"
    told = [
        c.post("/api/companion/chat", json={"text": f"一个人在家{i}"}, headers=auth(elder)).json()["family_told"]
        for i in range(rules.LOW_STREAK)
    ]
    assert told == [0] * (rules.LOW_STREAK - 1) + [2]  # 同户女儿 + 授权的儿子
    with SessionLocal() as db:
        for who in (daughter, son):
            sent = notify.sent_to(db, "companion", resident_id=who.id)
            assert sent and "孤独" in sent[-1].title and sent[-1].link == f"/s/companion/family?e={elder.id}"
        assert not notify.sent_to(db, "companion", resident_id=people["other"].id)
    # 24 小时内再低落不重复提醒
    r = c.post("/api/companion/chat", json={"text": "还是一个人"}, headers=auth(elder)).json()
    assert r["family_told"] == 0
    with SessionLocal() as db:
        assert len(db.scalars(select(CompanionAlert).where(CompanionAlert.resident_id == elder.id)).all()) == 1
    model.mood = "happy"


def test_report_for_family_only(c, people):
    elder = people["elder"]
    for who in ("daughter", "son"):
        r = c.get(f"/api/companion/report?elder_id={elder.id}", headers=auth(people[who]))
        assert r.status_code == 200, r.text
        data = r.json()
        assert len(data["days"]) == rules.REPORT_DAYS and data["alerts"] == 1
        assert data["total"]["lonely"] >= rules.LOW_STREAK and data["talks"] >= 5
        assert "text" not in json.dumps(data["days"])  # 不给聊天内容
    assert c.get(f"/api/companion/report?elder_id={elder.id}", headers=auth(people["other"])).status_code == 404
    home = c.get("/api/companion/home", headers=auth(people["son"])).json()
    assert [(e["id"], e["kind"]) for e in home["elders"]] == [(elder.id, "authorized")]


def test_asr(c, people, monkeypatch):
    got = {}

    def fake(db, data, kind):
        got["kind"], got["size"] = kind, len(data)
        return "今天腿有点疼"

    monkeypatch.setattr(service, "transcribe", fake)
    files = {"file": ("v.webm", b"\x1aE\xdf\xa3voice", "audio/webm;codecs=opus")}
    r = c.post("/api/companion/asr", files=files, headers=auth(people["elder"]))
    assert r.status_code == 200 and r.json() == {"text": "今天腿有点疼"} and got["kind"] == "audio/webm"
    bad = {"file": ("v.txt", b"hello", "text/plain")}
    assert c.post("/api/companion/asr", files=bad, headers=auth(people["elder"])).status_code == 400
    empty = {"file": ("v.webm", b"", "audio/webm")}
    assert c.post("/api/companion/asr", files=empty, headers=auth(people["elder"])).status_code == 400


def test_paper_once_a_day(c, people, model):
    r = c.post("/api/companion/paper", headers=auth(people["elder"]))
    assert r.status_code == 200 and r.json()["label"] == "AI 生成" and "义诊" in r.json()["text"]
    assert "周六义诊" in model.calls[-1][0]["content"]  # 稿子里用的是社区通知
    calls = len(model.calls)
    again = c.post("/api/companion/paper", headers=auth(people["elder"])).json()
    assert again["text"] == r.json()["text"] and len(model.calls) == calls


def test_operas(c, people):
    rows = c.get("/api/companion/operas", headers=auth(people["elder"])).json()
    assert any(o["title"] == "《葛麻》" and o["link"] for o in rows)


def test_messages(c, people, monkeypatch):
    stored = {}
    monkeypatch.setattr(storage, "put_bytes", lambda b, key, data, ct: stored.update({key: (data, ct)}))
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=600: f"https://s.test/{key}")
    elder, son = people["elder"], people["son"]
    r = c.post("/api/companion/messages", data={"elder_id": elder.id, "text": "妈，周末回来"}, headers=auth(son))
    assert r.status_code == 200 and not r.json()["voice"]
    files = {"file": ("v.m4a", b"\x00\x00\x00\x20ftypM4A voice", "audio/mp4")}
    r = c.post("/api/companion/messages", data={"elder_id": elder.id, "seconds": 8}, files=files, headers=auth(son))
    assert r.status_code == 200, r.text
    voice = r.json()
    assert voice["voice"] and voice["seconds"] == 8 and voice["audio_url"].startswith("https://s.test/")
    assert len(stored) == 1 and next(iter(stored)).endswith(".m4a")
    # 别户的人留不了言，空留言不行
    assert (
        c.post("/api/companion/messages", data={"elder_id": elder.id, "text": "hi"}, headers=auth(people["other"]))
    ).status_code == 404
    assert c.post("/api/companion/messages", data={"elder_id": elder.id}, headers=auth(son)).status_code == 400
    # 老人收到，点开记听过
    inbox = c.get("/api/companion/messages", headers=auth(elder)).json()
    assert [m["from"]["name"] for m in inbox][:2] == ["陪伴儿子", "陪伴儿子"]
    assert c.get("/api/companion/home", headers=auth(elder)).json()["unplayed"] == 2
    assert c.post(f"/api/companion/messages/{voice['id']}/played", headers=auth(elder)).json()["played"]
    assert c.post(f"/api/companion/messages/{voice['id']}/played", headers=auth(son)).status_code == 404
    sent = c.get(f"/api/companion/sent?elder_id={elder.id}", headers=auth(son)).json()
    assert [m["played"] for m in sent] == [True, False]
