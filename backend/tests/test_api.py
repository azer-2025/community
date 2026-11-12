from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.rules.eldercare import SOS_ESCALATE_AFTER
from app.services import jobs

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
    r = client.post(
        f"/api/tickets/{ticket['id']}/status", json={"status": "closed", "note": "居民自行解决"}, headers=sup
    )
    assert r.json()["status"] == "closed"


def test_sos_creates_ticket_and_handle_closes_it(client):
    duty = login(client, "zhiban")
    before = client.get("/api/alerts/pulse", headers=duty).json()
    # 挑一位没有进行中告警的老人（同一位老人有进行中的呼救时再按会并进那一条，D-138）
    busy = {a["elder"]["id"] for a in client.get("/api/alerts", headers=duty).json()}
    elder = next(e for e in client.get("/api/elders", headers=duty).json() if e["id"] not in busy and e["contacts"])
    alert = client.post("/api/dev/sos", json={"elder_id": elder["id"]}, headers=duty).json()
    # 呼救先通知家属，30 秒没人确认才升级值班、建特急工单（D-138）
    assert alert["ticket_id"] is None and alert["status"] == "notified"
    assert client.get("/api/alerts/pulse", headers=duty).json()["latest_id"] > before["latest_id"]
    jobs.run(
        "eldercare.escalate",
        datetime.fromisoformat(alert["created_at"][:-1]) + SOS_ESCALATE_AFTER + timedelta(seconds=1),
    )
    alert = next(a for a in client.get("/api/alerts", headers=duty).json() if a["id"] == alert["id"])
    assert alert["ticket_id"] and alert["status"] == "escalated"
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


def test_export_catalog_preview_and_files(client):
    mgr = login(client, "guanjia")
    cat = client.get("/api/export/catalog", headers=mgr).json()
    keys = {d["key"] for d in cat["datasets"]}
    assert "tickets" in keys and "audit" not in keys  # 调用日志仅平台管理员
    assert cat["metrics"] and cat["period"]["label"]
    pv = client.get("/api/export/data/residents/preview", headers=mgr).json()
    assert pv["total"] >= 100 and "****" in pv["rows"][0][6]  # 默认脱敏
    full = client.get("/api/export/data/residents/preview?mask=false", headers=mgr).json()
    assert "****" not in full["rows"][0][6]
    r = client.get("/api/export/data/tickets?format=csv", headers=mgr)
    assert (
        r.status_code == 200
        and r.content.startswith("﻿".encode())
        and "filename*=UTF-8''" in r.headers["content-disposition"]
    )
    r = client.get("/api/export/report?start=2026-01-01&end=2026-12-31", headers=mgr)
    assert r.status_code == 200 and r.content[:2] == b"PK"
    assert client.get("/api/export/data/audit", headers=mgr).status_code == 403
    assert client.get("/api/export/catalog?start=2026-05-01&end=2026-04-01", headers=mgr).status_code == 400
    logs = client.get("/api/export/logs", headers=mgr).json()
    assert logs[0]["dataset"] == "运营报表" and logs[1]["format"] == "csv"
    assert client.get("/api/export/catalog", headers=login(client, "zhiban")).status_code == 403
