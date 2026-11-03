from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.main import app

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def cs():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "kefu", "password": PASSWORD}).json()["token"]
        c.headers["Authorization"] = f"Bearer {token}"
        yield c


def test_waiting_first_come_first_served(cs):
    cs.post("/api/dev/handoff")
    cs.post("/api/dev/handoff")
    items = cs.get("/api/handoffs").json()
    statuses = [h["status"] for h in items]
    assert statuses == sorted(statuses, key=["waiting", "active"].index)  # 待接入在前
    waiting = [datetime.fromisoformat(h["created_at"]) for h in items if h["status"] == "waiting"]
    assert len(waiting) >= 2 and waiting == sorted(waiting)  # 先来的在前
    active = [datetime.fromisoformat(h["created_at"]) for h in items if h["status"] == "active"]
    assert active == sorted(active, reverse=True)
