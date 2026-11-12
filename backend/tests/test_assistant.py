"""私人助理（D-136）：一句话解析成草稿、确认建事项、日历和今日待办、勾选、到点站内信提醒、起草；别人的看不到。模型换成假的。"""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from g6_kit import FakeModel, auth, new_resident
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.ai import AiCall
from app.models.assistant import AssistantItem
from app.models.notify import NotifyMessage
from app.routers import assistant as router
from app.services import assistant as svc
from app.services import jobs
from app.timeutil import cn_date, utcnow


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    tomorrow = (cn_date(utcnow()) + timedelta(days=1)).isoformat()
    fake = FakeModel(
        [
            (
                "整理成私人助理里的一条事项",
                {
                    "kind": "event",
                    "title": "带妈妈去医院",
                    "date": tomorrow,
                    "time": "15:00",
                    "end_time": "",
                    "remind_before": 50,
                    "note": "",
                },
            ),
            ("帮居民起草一封邮件", {"subject": "请假申请", "content": "王经理您好：明天下午请半天假。"}),
        ]
    )
    monkeypatch.setattr(router, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    return fake


@pytest.fixture
def c(model):
    with TestClient(app) as client_:
        yield client_


def test_parse_then_confirm(c, model):
    me = new_resident("助理")
    h = auth(me)
    r = c.post("/api/assistant/parse", json={"text": "明天下午三点带妈妈去医院"}, headers=h)
    assert r.status_code == 200, r.text
    draft = r.json()
    assert draft["kind"] == "event" and draft["time"] == "15:00" and draft["title"] == "带妈妈去医院"
    assert draft["remind_before"] == 60  # 50 分钟对到最近的选项
    assert "明天下午三点" in model.calls[0][1]["content"]
    # 草稿不落库，确认后才建
    with SessionLocal() as db:
        assert not db.scalars(select(AssistantItem).where(AssistantItem.resident_id == me.id)).all()
        assert db.scalars(select(AiCall).where(AiCall.caller == "assistant")).first().capability == "text"
    body = {k: draft[k] for k in ("kind", "title", "day", "time", "end_time", "remind_before", "note", "said")}
    item = c.post("/api/assistant/items", json=body, headers=h).json()
    assert item["day"] == draft["day"] and item["time"] == "15:00" and item["remind_at"]
    week = c.get(f"/api/assistant/items?start={draft['day']}&end={draft['day']}", headers=h).json()["items"]
    assert [i["id"] for i in week] == [item["id"]]


def test_parse_leaves_unknown_blank():
    p = svc.parse('{"kind": "reminder", "title": "吃药", "date": "", "time": "早上"}', "早上提醒我吃药")
    assert p.kind == "reminder" and p.day is None and p.time == "" and set(p.missing) == {"day", "time"}
    with pytest.raises(ValueError):
        svc.parse("好的，我记下了", "x")


def test_today_done_and_validation(c):
    me = new_resident("助理")
    h = auth(me)
    today = cn_date(utcnow()).isoformat()
    todo = c.post("/api/assistant/items", json={"kind": "todo", "title": "买菜"}, headers=h).json()
    c.post("/api/assistant/items", json={"kind": "event", "title": "开会", "day": today, "time": "23:59"}, headers=h)
    got = c.get("/api/assistant/today", headers=h).json()
    assert [t["title"] for t in got["todos"]] == ["买菜"] and [s["title"] for s in got["schedule"]] == ["开会"]
    c.post(f"/api/assistant/items/{todo['id']}/done", json={"done": True}, headers=h)
    got = c.get("/api/assistant/today", headers=h).json()
    assert not got["todos"] and [t["title"] for t in got["done"]] == ["买菜"]
    # 校验：提醒要有时间、结束要晚于开始、提前时间要在选项里、查日历不能太长
    bad = [
        {"kind": "reminder", "title": "吃药", "day": today},
        {"kind": "event", "title": "开会", "day": today, "time": "10:00", "end_time": "09:00"},
        {"kind": "event", "title": "开会", "day": today, "time": "10:00", "remind_before": 7},
        {"kind": "event", "title": "", "day": today},
        {"kind": "nope", "title": "x"},
    ]
    for b in bad:
        assert c.post("/api/assistant/items", json=b, headers=h).status_code == 400, b
    assert c.get("/api/assistant/items?start=2026-01-01&end=2026-06-01", headers=h).status_code == 400


def test_others_cannot_see(c, model):
    me, other = new_resident("助理"), new_resident("助理")
    item = c.post("/api/assistant/items", json={"kind": "todo", "title": "我的事"}, headers=auth(me)).json()
    draft = c.post(
        "/api/assistant/drafts",
        json={"kind": "email", "scene": "leave", "tone": "formal", "to": "王经理", "points": "明天下午请半天假"},
        headers=auth(me),
    ).json()
    assert draft["subject"] == "请假申请" and draft["copy"].endswith("（内容由 AI 生成）")
    h2 = auth(other)
    for path in (f"/api/assistant/items/{item['id']}", f"/api/assistant/drafts/{draft['id']}"):
        assert c.get(path, headers=h2).status_code == 404
    assert c.post(f"/api/assistant/items/{item['id']}/done", json={}, headers=h2).status_code == 404
    assert c.delete(f"/api/assistant/items/{item['id']}", headers=h2).status_code == 404
    assert c.get("/api/assistant/today", headers=h2).json()["todos"] == []
    assert c.get("/api/assistant/drafts", headers=h2).json()["items"] == []
    assert c.get("/api/assistant/today").status_code == 401


def test_remind_job(c):
    me = new_resident("助理")
    h = auth(me)
    now = utcnow()
    soon = (now + timedelta(minutes=40)).replace(tzinfo=UTC).astimezone(svc.CN)
    body = {
        "kind": "event",
        "title": "接孩子",
        "day": soon.date().isoformat(),
        "time": soon.strftime("%H:%M"),
        "remind_before": 30,
    }
    item = c.post("/api/assistant/items", json=body, headers=h).json()
    done = c.post("/api/assistant/items", json=body | {"title": "已经做了"}, headers=h).json()
    c.post(f"/api/assistant/items/{done['id']}/done", json={"done": True}, headers=h)
    remind_at = datetime.fromisoformat(item["remind_at"].removesuffix("Z"))
    with SessionLocal() as db:
        jobs.run("assistant.remind", remind_at + timedelta(seconds=30), db=db)
        sent = db.scalars(
            select(NotifyMessage).where(NotifyMessage.target_id == me.id, NotifyMessage.biz == "assistant")
        ).all()
        assert [m.link for m in sent] == [f"/s/assistant/i/{item['id']}"] and sent[0].channel == "app"
        jobs.run("assistant.remind", remind_at + timedelta(minutes=2), db=db)  # 只提醒一次
        assert (
            len(
                db.scalars(
                    select(NotifyMessage).where(NotifyMessage.target_id == me.id, NotifyMessage.biz == "assistant")
                ).all()
            )
            == 1
        )
    assert c.get(f"/api/assistant/items/{item['id']}", headers=h).json()["reminded_at"]
    # 改了时间重新提醒
    later = (soon + timedelta(hours=1)).strftime("%H:%M")
    if later > body["time"]:
        again = c.put(f"/api/assistant/items/{item['id']}", json=body | {"time": later}, headers=h).json()
        assert again["reminded_at"] is None and again["remind_at"]


def test_model_down(c, model):
    me = new_resident("助理")
    model.fail = True
    r = c.post("/api/assistant/parse", json={"text": "明天买菜"}, headers=auth(me))
    assert r.status_code == 502
    with SessionLocal() as db:
        assert db.scalars(select(AiCall).where(AiCall.caller == "assistant", AiCall.ok.is_(False))).first()
