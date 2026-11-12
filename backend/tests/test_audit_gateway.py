"""网关用的中台接口：令牌校验与停用（A2-13）、写审计（A2-11、A2-14）、参数脱敏（A2-12）、居民身份解析（A2-17）、
服务注册表（A2-15）、幂等键（A2-21）。网关端的测试在 mcp/gateway/tests/。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import security
from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.audit import AuditLog, IdempotencyRecord, McpService
from app.models.houses import Resident
from app.services.audit import PENDING_TIMEOUT, issue_client, mask, mask_text
from app.timeutil import utcnow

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


def agent_auth(client, token: str, resident_token: str = "") -> dict:
    body = {"token": token, "resident_token": resident_token}
    return client.post("/api/internal/platform/agent-auth", json=body, headers=SERVICE).json()


def test_agent_auth(client, admin):
    with SessionLocal() as db:
        token = issue_client(db, "校验测试智能体", ["hello", "hys-ticket"])
    assert agent_auth(client, token) == {
        "ok": True,
        "agent": "校验测试智能体",
        "scopes": ["hello", "hys-ticket"],
        "user_id": None,
        "household_id": None,
        "merchant_user_id": None,  # 带了商户令牌才有（D-216，tests/test_shop_agent_auth.py）
    }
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


# ---- A2-17 居民身份解析 ----


@pytest.fixture(scope="module")
def resident(client):
    with SessionLocal() as db:
        return db.scalars(select(Resident).order_by(Resident.id)).first()


def test_resident_token_round_trip(resident):
    token = security.create_resident_token(resident.id, resident.house_id)
    assert security.read_resident_token(token) == (resident.id, resident.house_id)
    assert security.read_resident_token(token[:-2] + "xx") is None  # 改了签名
    assert security.read_resident_token("abc") is None


def test_resident_and_staff_tokens_not_interchangeable(client, resident):
    staff = security.create_token(1, 0)
    resident_token = security.create_resident_token(1, resident.house_id)
    assert security.read_resident_token(staff) is None
    assert security.read_token(resident_token) is None
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {resident_token}"}).status_code == 401


def test_expired_resident_token(monkeypatch, resident):
    monkeypatch.setattr(security, "RESIDENT_TOKEN_TTL_HOURS", -1)
    assert security.read_resident_token(security.create_resident_token(resident.id, resident.house_id)) is None


def test_agent_auth_resolves_resident(client, resident):
    with SessionLocal() as db:
        token = issue_client(db, "居民身份测试智能体", ["hello"])
    good = security.create_resident_token(resident.id, resident.house_id)
    assert agent_auth(client, token, good) == {
        "ok": True,
        "agent": "居民身份测试智能体",
        "scopes": ["hello"],
        "user_id": resident.id,
        "household_id": resident.house_id,
        "merchant_user_id": None,
    }
    cases = [
        ("abc.def", "居民令牌无效或已过期"),
        (security.create_token(resident.id, 0), "居民令牌无效或已过期"),
        (security.create_resident_token(999999, 1), "居民 999999 不存在"),
        (security.create_resident_token(resident.id, resident.house_id + 1000), "居民绑定的房屋已变化，要重新登录"),
    ]
    for bad, reason in cases:
        assert agent_auth(client, token, bad) == {"ok": False, "agent": "居民身份测试智能体", "reason": reason}


# ---- A2-15 服务注册表 ----


def test_registry_lists_enabled_services(client):
    services = {s["name"]: s for s in client.get("/api/internal/platform/services", headers=SERVICE).json()}
    with SessionLocal() as db:
        enabled = set(db.scalars(select(McpService.name).where(McpService.enabled)).all())
    assert set(services) == enabled
    assert "amap" not in services  # 演示数据里高德是停用的
    hello = services["hello"]
    assert hello["url"] == "http://127.0.0.1:8201/mcp"
    assert hello["tools"] == [
        {"name": "echo", "risk": "read"},
        {"name": "now", "risk": "read"},
        {"name": "whoami", "risk": "read"},
    ]
    assert {t["risk"] for t in services["hys-ticket"]["tools"]} >= {"read", "write"}


def test_registry_needs_service_token(client, admin):
    assert client.get("/api/internal/platform/services", headers=admin).status_code == 401


# ---- A2-21 幂等键 ----


def idem(client, action: str, **extra) -> dict:
    body = {"agent": "幂等测试智能体", "resident_id": 3, "tool": "create_ticket", "key": "k-1", **extra}
    r = client.post(f"/api/internal/platform/idempotency/{action}", json=body, headers=SERVICE)
    assert r.status_code == 200, r.text
    return r.json()


def test_idempotency_claim_finish(client):
    result = {"content": [], "structuredContent": {"ok": True, "data": {"ticket_no": "T-1"}}, "isError": False}
    assert idem(client, "claim") == {"state": "new", "result": None}
    assert idem(client, "claim") == {"state": "pending", "result": None}  # 第一次还没调完
    assert idem(client, "finish", result=result) == {"ok": True}
    assert idem(client, "claim") == {"state": "done", "result": result}
    # 换居民、换工具、换键都是另一个键
    assert idem(client, "claim", resident_id=4)["state"] == "new"
    assert idem(client, "claim", tool="cancel_ticket")["state"] == "new"
    assert idem(client, "claim", key="k-2")["state"] == "new"


def test_idempotency_release_lets_retry(client):
    assert idem(client, "claim", key="k-fail")["state"] == "new"
    assert idem(client, "release", key="k-fail") == {"ok": True}
    assert idem(client, "claim", key="k-fail")["state"] == "new"


def test_idempotency_finish_without_claim(client):
    body = {"agent": "幂等测试智能体", "resident_id": 0, "tool": "x", "key": "never-claimed", "result": {}}
    assert client.post("/api/internal/platform/idempotency/finish", json=body, headers=SERVICE).status_code == 409


def test_idempotency_stale_records_expire(client):
    assert idem(client, "claim", key="k-stuck")["state"] == "new"
    with SessionLocal() as db:
        row = db.scalar(select(IdempotencyRecord).where(IdempotencyRecord.key == "k-stuck"))
        row.created_at = utcnow() - PENDING_TIMEOUT - timedelta(seconds=1)  # 占住后网关断了，一直没结果
        db.commit()
    assert idem(client, "claim", key="k-stuck")["state"] == "new"

    assert idem(client, "claim", key="k-old")["state"] == "new"
    idem(client, "finish", key="k-old", result={"content": []})
    with SessionLocal() as db:
        row = db.scalar(select(IdempotencyRecord).where(IdempotencyRecord.key == "k-old"))
        row.created_at = utcnow() - timedelta(days=2)
        db.commit()
    assert idem(client, "claim", key="k-old")["state"] == "new"


def test_idempotency_key_length(client):
    body = {"agent": "a", "resident_id": 0, "tool": "x", "key": "k" * 65}
    assert client.post("/api/internal/platform/idempotency/claim", json=body, headers=SERVICE).status_code == 422


def test_register_command(client, monkeypatch):
    from app.agent import register

    tools = [{"name": "list_parcels", "title": "我的快递", "description": "", "risk": "read", "params": []}]

    async def probe(url, headers):
        return {"server_name": "parcels", "instructions": "快递服务", "tools": tools}

    monkeypatch.setattr(register.mcp_registry, "probe", probe)
    service = register.register("hys-parcels-test", "http://127.0.0.1:8210/mcp", "快递", "成员 B")
    assert (service.kind, service.enabled, service.title, service.summary) == ("builtin", True, "快递", "快递服务")
    # 再登记一次：换地址、重读工具，还是同一条
    tools.append({"name": "track_parcel", "title": "", "description": "", "risk": "read", "params": []})
    again = register.register("hys-parcels-test", "http://127.0.0.1:8211/mcp", "", "成员 B")
    assert again.id == service.id
    assert (again.url, again.title) == ("http://127.0.0.1:8211/mcp", "快递")
    names = {s["name"]: s for s in client.get("/api/internal/platform/services", headers=SERVICE).json()}
    assert [t["name"] for t in names["hys-parcels-test"]["tools"]] == ["list_parcels", "track_parcel"]
    # 工具名和别的服务重复时拒绝
    tools[:] = [{"name": "echo", "title": "", "description": "", "risk": "read", "params": []}]
    with pytest.raises(SystemExit, match="echo"):
        register.register("hys-other-test", "http://127.0.0.1:8212/mcp", "", "成员 B")
