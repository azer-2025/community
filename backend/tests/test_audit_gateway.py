"""网关用的中台接口：令牌校验与停用（A2-13）、写审计（A2-11、A2-14）、参数脱敏（A2-12）。网关端的测试在 mcp/gateway/tests/。"""

import pytest
from fastapi.testclient import TestClient

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.audit import AuditLog
from app.services.audit import issue_client, mask, mask_text

PASSWORD = "Hys@2026"
SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def admin(client):
    token = client.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


# ---- 脱敏 ----


@pytest.mark.parametrize(
    ("raw", "masked"),
    [
        ("13812345678", "138****5678"),
        ("电话：+86 138-1234-5678", "电话：+86 138-****-5678"),
        ("8613812345678", "86138****5678"),
        ("42010619900101123X", "4201**********123X"),
        ("身份证420106199001011234，手机15900001111", "身份证4201**********1234，手机159****1111"),
        ("订单 T202611051234567890", "订单 T202611051234567890"),  # 18 位但不是身份证格式
        ("工单 138123456789", "工单 138123456789"),  # 12 位数字，不是手机号
        ("12345678901", "12345678901"),  # 不是 1[3-9] 开头
    ],
)
def test_mask_text(raw, masked):
    assert mask_text(raw) == masked


def test_mask_nested_and_numbers():
    raw = {"who": {"phone": 13812345678, "ids": ["42010619900101123X"]}, "count": 3, "ok": True}
    assert mask(raw) == {"who": {"phone": "138****5678", "ids": ["4201**********123X"]}, "count": 3, "ok": True}


# ---- 令牌校验与停用 ----


def agent_auth(client, token: str) -> dict:
    return client.post("/api/internal/platform/agent-auth", json={"token": token}, headers=SERVICE).json()


def test_agent_auth(client, admin):
    with SessionLocal() as db:
        token = issue_client(db, "校验测试智能体", ["hello", "hys-ticket"])
    assert agent_auth(client, token) == {"ok": True, "agent": "校验测试智能体", "scopes": ["hello", "hys-ticket"]}
    assert agent_auth(client, "") == {"ok": False, "agent": "", "reason": "没有带令牌"}
    assert agent_auth(client, "hys_wrong-token-123") == {"ok": False, "agent": "", "reason": "令牌无效（hys_wrong-…）"}

    listed = {c["name"]: c for c in client.get("/api/platform/clients", headers=admin).json()}
    cid = listed["校验测试智能体"]["id"]
    assert listed["校验测试智能体"]["enabled"] is True
    assert client.post(f"/api/platform/clients/{cid}/toggle", headers=admin).json() == {"enabled": False}
    assert agent_auth(client, token) == {"ok": False, "agent": "校验测试智能体", "reason": "智能体已停用"}
    assert client.post(f"/api/platform/clients/{cid}/toggle", headers=admin).json() == {"enabled": True}
    assert agent_auth(client, token)["ok"] is True


def test_issue_duplicate_name(client, admin):
    body = {"name": "重名测试智能体", "scopes": ["hello"]}
    assert client.post("/api/platform/clients", json=body, headers=admin).status_code == 200
    r = client.post("/api/platform/clients", json=body, headers=admin)
    assert r.status_code == 400
    assert r.json()["detail"] == "同名智能体已存在"


def test_toggle_unknown_client(client, admin):
    assert client.post("/api/platform/clients/999999/toggle", headers=admin).status_code == 404


# ---- 写审计 ----


def test_write_audit_masks_and_is_queryable(client, admin):
    body = {
        "trace_id": "trace-write-test",
        "agent": "写审计测试智能体",
        "service": "hys-identity",
        "tool": "verify_phone",
        "risk": "write",
        "duration_ms": 12,
        "ok": False,
        "error": "手机号 13812345678 不在台账里",
        "params": {"phone": "13812345678"},
        "source": "10.0.0.5",
    }
    r = client.post("/api/internal/platform/audit", json=body, headers=SERVICE)
    assert r.status_code == 201
    with SessionLocal() as db:
        log = db.get(AuditLog, r.json()["id"])
        assert log.params == {"phone": "138****5678"}
        assert log.error == "手机号 138****5678 不在台账里"
    page = client.get("/api/platform/audit?agent=写审计测试智能体&failed=true", headers=admin).json()
    [item] = page["items"]
    assert (item["params"], item["source"], item["error"]) == (
        {"phone": "138****5678"},
        "10.0.0.5",
        "手机号 138****5678 不在台账里",
    )


def test_write_rejection_without_tool(client):
    body = {"trace_id": "t-reject", "ok": False, "error": "令牌无效（hys_xxxx…）", "source": "1.2.3.4"}
    assert client.post("/api/internal/platform/audit", json=body, headers=SERVICE).status_code == 201


def test_write_audit_rejects_unknown_resident_and_bad_risk(client):
    base = {"trace_id": "t", "ok": True}
    assert (
        client.post("/api/internal/platform/audit", json={**base, "resident_id": 999999}, headers=SERVICE).status_code
        == 422
    )
    assert (
        client.post("/api/internal/platform/audit", json={**base, "risk": "danger"}, headers=SERVICE).status_code == 422
    )


def test_audit_endpoints_need_service_token(client, admin):
    assert (
        client.post("/api/internal/platform/audit", json={"trace_id": "t", "ok": True}, headers=admin).status_code
        == 401
    )
    assert client.post("/api/internal/platform/agent-auth", json={"token": "x"}).status_code == 401
