"""写作翻译（D-136）：写作、翻译、润色（标出改动）、拍照取字、历史记录、用量；别人的看不到。模型和文字识别换成假的。"""

import pytest
from fastapi.testclient import TestClient
from g6_kit import FakeModel, auth, new_resident
from sqlalchemy import select

from app import config
from app.ai import vision
from app.ai.vision import VisionResult
from app.db import SessionLocal
from app.main import app
from app.models.ai import AiCall
from app.routers import writing as router
from app.rules import writing as rules
from app.services import writing as svc


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel(
        [
            ("写作助手", "李老师您好：孩子发烧，明天请一天假。【姓名】"),
            ("专业翻译", "Take one tablet twice a day."),
            ("中文编辑", {"text": "到时候不见不散！", "changes": [{"from": "侯", "to": "候", "why": "错别字"}]}),
        ]
    )
    monkeypatch.setattr(router, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    return fake


@pytest.fixture
def c(model):
    with TestClient(app) as client_:
        yield client_


def test_three_modes_history_and_usage(c, model):
    me = new_resident("写作")
    h = auth(me)
    w = c.post(
        "/api/writing/write", json={"scene": "leave", "to": "李老师", "points": "孩子发烧请一天假"}, headers=h
    ).json()
    assert w["result"].startswith("李老师您好") and w["copy"].endswith("（内容由 AI 生成）") and w["tokens"] > 0
    assert "请假条" in model.calls[-1][0]["content"] and "李老师" in model.calls[-1][1]["content"]
    t = c.post("/api/writing/translate", json={"text": "每日两次，每次一片", "target": "en"}, headers=h).json()
    assert t["result"] == "Take one tablet twice a day." and t["title"] == "自动识别 → 英语"
    assert "英语" in model.calls[-1][0]["content"]
    p = c.post("/api/writing/polish", json={"text": "到时侯不见不散"}, headers=h).json()
    assert p["result"] == "到时候不见不散！" and p["changes"][0]["why"] == "错别字"
    assert {"op": "del", "text": "侯"} in p["diff"] and {"op": "ins", "text": "候"} in p["diff"]
    items = c.get("/api/writing/records", headers=h).json()["items"]
    assert [i["mode"] for i in items] == ["polish", "translate", "write"]
    assert [i["id"] for i in c.get("/api/writing/records?mode=write", headers=h).json()["items"]] == [w["id"]]
    usage = c.get("/api/writing/usage", headers=h).json()
    assert usage["month_calls"] == 3 and usage["month_tokens"] == w["tokens"] + t["tokens"] + p["tokens"]
    assert usage["free"] and usage["price_per_call"] == 0
    with SessionLocal() as db:
        assert db.scalars(select(AiCall).where(AiCall.caller == "writing", AiCall.capability == "text")).first()
    # 别人看不到、删不了
    other = auth(new_resident("写作"))
    assert c.get(f"/api/writing/records/{w['id']}", headers=other).status_code == 404
    assert c.delete(f"/api/writing/records/{w['id']}", headers=other).status_code == 404
    assert c.get("/api/writing/records", headers=other).json()["items"] == []
    assert c.delete(f"/api/writing/records/{w['id']}", headers=h).status_code == 204
    assert c.get(f"/api/writing/records/{w['id']}", headers=h).status_code == 404


def test_validation(c):
    h = auth(new_resident("写作"))
    bad = [
        ("/api/writing/write", {"scene": "nope", "points": "x"}),
        ("/api/writing/write", {"scene": "leave", "points": "  "}),
        ("/api/writing/translate", {"text": "hi", "target": "xx"}),
        ("/api/writing/translate", {"text": "hi", "source": "en", "target": "en"}),
        ("/api/writing/translate", {"text": "字" * (rules.TEXT_MAX + 1), "target": "en"}),
        ("/api/writing/polish", {"text": ""}),
    ]
    for path, body in bad:
        assert c.post(path, json=body, headers=h).status_code == 400, body


def test_photo_ocr(c, monkeypatch):
    h = auth(new_resident("写作"))
    seen = []

    def fake_ocr(http, db, path, caller="cli"):
        seen.append(path)
        assert path.read_bytes() == b"jpeg" and caller == "writing"
        return VisionResult("Keep out of reach of children.", 1, 1, 0)

    monkeypatch.setattr(vision, "ocr", fake_ocr)
    r = c.post("/api/writing/ocr", files={"photo": ("m.jpg", b"jpeg", "image/jpeg")}, headers=h)
    assert r.json()["text"] == "Keep out of reach of children."
    assert not seen[0].exists()  # 照片识别完就删
    big = b"x" * (rules.PHOTO_MAX_MB * 1024 * 1024 + 1)
    assert c.post("/api/writing/ocr", files={"photo": ("m.jpg", big, "image/jpeg")}, headers=h).status_code == 400


def test_model_down_and_bad_polish(c, model):
    h = auth(new_resident("写作"))
    model.fail = True
    assert c.post("/api/writing/polish", json={"text": "你好"}, headers=h).status_code == 502
    assert svc.parse_polish("直接给了全文", "原文") == ("直接给了全文", [])


def test_work_fragment_and_final_draft_are_private_and_explicit(c, model, monkeypatch):
    owner = auth(new_resident("工作助手"))
    other = auth(new_resident("工作助手"))
    old = c.post(
        "/api/writing/write", json={"scene": "leave", "points": "私密上下文，仅合成测试"}, headers=owner
    ).json()
    path = f"/api/writing/records/{old['id']}"
    fake = FakeModel([("工作助手的局部改写编辑", "只改这一小段")])
    monkeypatch.setattr(router, "_complete", fake)
    rewrite = {"paragraph": "明天请一天假", "goal": "简洁"}
    final = {"draft": "另存的合成定稿"}
    for action, payload in (("rewrite", rewrite), ("finalize", final)):
        assert c.post(f"{path}/{action}", json=payload).status_code == 401
        assert c.post(f"{path}/{action}", json=payload, headers=other).status_code == 404
    assert not fake.calls

    preview = c.post(f"{path}/rewrite", json=rewrite, headers=owner)
    assert preview.status_code == 200 and preview.json() == {"text": "只改这一小段"}
    prompt = fake.calls[0][1]["content"]
    assert rewrite["paragraph"] in prompt and rewrite["goal"] in prompt
    assert "私密上下文" not in prompt and "李老师您好" not in prompt
    assert c.get(path, headers=owner).json()["result"] == old["result"]
    assert len(c.get("/api/writing/records", headers=owner).json()["items"]) == 1

    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    assert c.post(f"{path}/rewrite", json=rewrite, headers=owner).status_code == 503
    assert c.post(f"{path}/finalize", json={"draft": old["result"]}, headers=owner).status_code == 400
    out = c.post(f"{path}/finalize", json=final, headers=owner)
    assert out.status_code == 200 and out.json()["result"] == final["draft"]
    assert out.json()["id"] != old["id"]
    assert c.get(path, headers=owner).json()["result"] == old["result"]
    assert c.get(f"/api/writing/records/{out.json()['id']}", headers=other).status_code == 404
    assert len(c.get("/api/writing/records", headers=owner).json()["items"]) == 2
    assert c.get("/api/writing/usage", headers=owner).json()["month_calls"] == 1
