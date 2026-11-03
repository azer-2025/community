import pytest
from fastapi.testclient import TestClient

from app.main import app

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def mgr():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "guanjia", "password": PASSWORD}).json()["token"]
        c.headers["Authorization"] = f"Bearer {token}"
        yield c


def test_houses_paged_with_totals_over_all_pages(mgr):
    first = mgr.get("/api/houses?building=1栋&size=30").json()
    assert first["total"] == 100 and len(first["items"]) == 30
    pages = [first] + [mgr.get(f"/api/houses?building=1栋&size=30&page={p}").json() for p in (2, 3, 4)]
    assert [len(p["items"]) for p in pages] == [30, 30, 30, 10]
    ids = [h["id"] for p in pages for h in p["items"]]
    assert len(set(ids)) == 100
    assert first["residents"] == sum(len(h["residents"]) for p in pages for h in p["items"])
    assert first["activated"] == sum(any(r["activated"] for r in h["residents"]) for p in pages for h in p["items"])
    assert first["units"] == ["1", "2"]


def test_houses_filter_counts(mgr):
    r = mgr.get("/api/houses?building=1栋&unit=2").json()
    assert r["total"] == 50 and all(h["unit"] == "2" for h in r["items"])
