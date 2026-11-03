from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.main import app

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def sup():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "zhuguan", "password": PASSWORD}).json()["token"]
        c.headers["Authorization"] = f"Bearer {token}"
        yield c


def due(t):
    return datetime.fromisoformat(t["due_at"])


def test_open_tickets_most_urgent_first(sup):
    items = sup.get("/api/tickets?status=open").json()
    assert items and [due(t) for t in items] == sorted(due(t) for t in items)
    assert items[0]["overdue"]  # 演示数据里有超时单，应排在最前


def test_warning_and_overdue_filtered_in_query(sup):
    open_items = sup.get("/api/tickets?status=open").json()
    warning = sup.get("/api/tickets?status=open&only=warning").json()
    overdue = sup.get("/api/tickets?only=overdue").json()
    assert [t["id"] for t in warning] == [t["id"] for t in open_items if t["overdue"] or t["due_soon"]]
    assert [t["id"] for t in overdue] == [t["id"] for t in open_items if t["overdue"]]


def test_all_tickets_newest_first(sup):
    items = sup.get("/api/tickets").json()
    created = [datetime.fromisoformat(t["created_at"]) for t in items]
    assert created == sorted(created, reverse=True)
