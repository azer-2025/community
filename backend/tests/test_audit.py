from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.timeutil import cn_today

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def admin_headers():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}).json()["token"]
        yield c, {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("days", [7, 30])
def test_usage_daily_is_whole_cn_days_including_today(admin_headers, days):
    client, headers = admin_headers
    u = client.get(f"/api/platform/usage?days={days}", headers=headers).json()
    today = cn_today()
    expected = [(today - timedelta(days=i)).strftime("%m-%d") for i in range(days - 1, -1, -1)]
    assert [d["date"] for d in u["daily"]] == expected  # 没有调用的日子也在，补 0
    assert sum(d["calls"] for d in u["daily"]) == sum(r["calls"] for r in u["by_agent"])  # 同一窗口


def test_usage_days_out_of_range(admin_headers):
    client, headers = admin_headers
    assert client.get("/api/platform/usage?days=0", headers=headers).status_code == 422
