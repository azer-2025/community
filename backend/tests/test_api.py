import os
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.mkdtemp()}/test.db"
os.environ["DEV_MODE"] = "1"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def login(client, username):
    token = client.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_login_wrong_password(client):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "x"}).status_code == 400


def test_requires_token(client):
    assert client.get("/api/tickets").status_code == 401


def test_role_permissions(client):
    cs = login(client, "kefu")
    assert client.get("/api/handoffs", headers=cs).status_code == 200
    assert client.get("/api/elders", headers=cs).status_code == 403
    assert client.get("/api/platform/audit", headers=login(client, "guanjia")).status_code == 403


def test_assign_and_close_flow(client):
    sup = login(client, "zhuguan")
    pending = client.get("/api/tickets?status=pending", headers=sup).json()
    ticket = pending[0]
    cands = client.get(f"/api/tickets/{ticket['id']}/candidates", headers=sup).json()
    worker = (cands["recommended"] or cands["others"])[0]
    r = client.post(f"/api/tickets/{ticket['id']}/assign", json={"worker_id": worker["id"]}, headers=sup)
    assert r.status_code == 200 and r.json()["status"] == "assigned"
    # 关闭必须写原因
    assert client.post(f"/api/tickets/{ticket['id']}/status", json={"status": "closed"}, headers=sup).status_code == 400
    # 不允许的跳转
    assert client.post(f"/api/tickets/{ticket['id']}/status", json={"status": "done"}, headers=sup).status_code == 400
    r = client.post(f"/api/tickets/{ticket['id']}/status", json={"status": "closed", "note": "居民自行解决"}, headers=sup)
    assert r.json()["status"] == "closed"


def test_sos_creates_ticket_and_handle_closes_it(client):
    duty = login(client, "zhiban")
    before = client.get("/api/alerts/pulse", headers=duty).json()
    alert = client.post("/api/dev/sos", json={}, headers=duty).json()
    assert alert["ticket_id"] and alert["status"] == "notified"
    assert client.get("/api/alerts/pulse", headers=duty).json()["latest_id"] > before["latest_id"]
    r = client.post(f"/api/alerts/{alert['id']}/handle", json={"outcome": "误触"}, headers=duty)
    assert r.json()["status"] == "handled"
    ticket = client.get(f"/api/tickets/{alert['ticket_id']}", headers=duty).json()
    assert ticket["status"] == "done" and ticket["source"] == "alarm"


def test_health_note_hidden_without_consent(client):
    mgr = login(client, "guanjia")
    elders = client.get("/api/elders", headers=mgr).json()
    no_consent = next(e for e in elders if not e["health_consent"])
    assert client.get(f"/api/elders/{no_consent['id']}", headers=mgr).json()["health_note"] == ""


def test_handoff_claim_reply_close(client):
    cs = login(client, "kefu")
    h = client.post("/api/dev/handoff", headers=cs).json()
    assert client.post(f"/api/handoffs/{h['id']}/messages", json={"text": "您好"}, headers=cs).status_code == 400
    client.post(f"/api/handoffs/{h['id']}/claim", headers=cs)
    r = client.post(f"/api/handoffs/{h['id']}/messages", json={"text": "您好"}, headers=cs)
    assert r.json()["messages"][-1]["sender"] == "staff"
    assert client.post(f"/api/handoffs/{h['id']}/close", headers=cs).json()["status"] == "closed"


def test_import_csv(client):
    mgr = login(client, "guanjia")
    csv_text = "楼栋,单元,房号,面积,姓名,手机号,关系\n2栋,1,0101,88,测试甲,13900000001,业主\n2栋,1,0101,88,测试乙,123,家属\n"
    r = client.post("/api/houses/import", files={"file": ("h.csv", csv_text.encode(), "text/csv")}, headers=mgr).json()
    assert r["houses"] == 1 and r["residents"] == 1 and len(r["errors"]) == 1
