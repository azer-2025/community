"""居民意见反馈（D-115）：居民端提交，运营端用服务令牌从内部接口按 id 接着拉。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.ai import AiCall
from app.models.houses import Resident
from app.security import create_resident_token
from app.timeutil import utcnow

SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


@pytest.fixture(scope="module")
def me():
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated)).first()
        return r.name, r.house.label, {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def test_submit_and_pull(c, me):
    name, label, headers = me
    start = c.get("/api/internal/feedback", headers=SERVICE).json()["items"]
    after = start[-1]["id"] if start else 0
    r = c.post(
        "/api/feedback",
        json={"entry": "chat", "tag": "outdated", "question": "高龄津贴多少钱", "answer": "每月 100 元"},
        headers=headers,
    )
    assert r.status_code == 201, r.text
    r = c.post(
        "/api/feedback", json={"entry": "settings", "tag": "missing", "content": "想在线交物业费"}, headers=headers
    )
    assert r.status_code == 201
    items = c.get("/api/internal/feedback", params={"after_id": after}, headers=SERVICE).json()["items"]
    assert [(i["entry"], i["tag"]) for i in items] == [("chat", "outdated"), ("settings", "missing")]
    assert items[0]["answer"] == "每月 100 元"
    # 运营端只看到「几栋住户」，不带姓名、房号
    assert items[0]["user_label"].endswith("住户")
    assert name not in str(items) and label not in str(items)
    # 接着上次拉到的往后拉，没有新的就是空
    last = items[-1]["id"]
    assert c.get("/api/internal/feedback", params={"after_id": last}, headers=SERVICE).json()["items"] == []


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"entry": "x", "tag": "other", "content": "a"}, "入口"),
        ({"entry": "settings", "tag": "x", "content": "a"}, "分类"),
        ({"entry": "settings", "tag": "other", "content": "  "}, "遇到了什么问题"),
        ({"entry": "chat", "tag": "other"}, "AI 的回答"),
    ],
)
def test_bad_feedback(c, me, body, detail):
    r = c.post("/api/feedback", json=body, headers=me[2])
    assert r.status_code == 400 and detail in r.json()["detail"]


def test_needs_resident_and_service_token(c, me):
    assert c.post("/api/feedback", json={"entry": "settings", "tag": "other", "content": "a"}).status_code == 401
    assert c.get("/api/internal/feedback", headers=me[2]).status_code == 401


def test_ai_usage_by_day(c):
    with SessionLocal() as db:
        db.add_all(
            [
                AiCall(
                    at=utcnow(),
                    capability="vision",
                    model="qwen-vl-test",
                    caller="study",
                    ok=True,
                    elapsed_ms=900,
                    input_tokens=1200,
                    output_tokens=300,
                    cost_yuan=0.0042,
                ),
                AiCall(
                    at=utcnow(),
                    capability="vision",
                    model="qwen-vl-test",
                    caller="study",
                    ok=False,
                    error="超时",
                    elapsed_ms=60000,
                ),
            ]
        )
        db.commit()
    items = c.get("/api/internal/ai/usage", params={"days": 1}, headers=SERVICE).json()["items"]
    row = next(i for i in items if i["model"] == "qwen-vl-test")
    assert (row["calls"], row["failed"], row["input_tokens"], row["output_tokens"]) == (2, 1, 1200, 300)
    assert row["cost_yuan"] == 0.0042
