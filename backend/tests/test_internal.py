"""服务令牌与内部接口保护（A2-06、A2-07，D-110）：/api/internal/* 只认服务令牌。"""

import re

import pytest
from fastapi.testclient import TestClient

from app.config import SERVICE_TOKEN
from app.main import INTERNAL_PREFIX, app

PASSWORD = "Hys@2026"
SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def staff_token(client) -> str:
    return client.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}).json()["token"]


def internal_calls() -> list[tuple[str, str]]:
    """全部内部接口（方法, 路径），路径参数填 1。任何域新加的内部接口都会自动进这个列表。"""
    return [
        (method.upper(), re.sub(r"\{[^}]+\}", "1", path))
        for path, ops in app.openapi()["paths"].items()
        if path.startswith(INTERNAL_PREFIX + "/")
        for method in ops
    ]


def test_internal_routes_exist():
    assert ("GET", "/api/internal/platform/ping") in internal_calls()


@pytest.mark.parametrize(("method", "path"), internal_calls())
@pytest.mark.parametrize(
    "authorization",
    [None, "", "Bearer", "Bearer wrong-token", f"Basic {SERVICE_TOKEN}", f"bearer {SERVICE_TOKEN}x"],
)
def test_internal_rejects_without_service_token(client, method, path, authorization):
    headers = {} if authorization is None else {"Authorization": authorization}
    r = client.request(method, path, headers=headers)
    assert r.status_code == 401, (method, path, r.status_code)
    assert "服务令牌" in r.json()["detail"]


@pytest.mark.parametrize(("method", "path"), internal_calls())
def test_internal_rejects_staff_token(client, staff_token, method, path):
    r = client.request(method, path, headers={"Authorization": f"Bearer {staff_token}"})
    assert r.status_code == 401, (method, path, r.status_code)


def test_service_token_works(client):
    r = client.get("/api/internal/platform/ping", headers=SERVICE)
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_service_token_is_not_a_staff_login(client):
    assert client.get("/api/platform/clients", headers=SERVICE).status_code == 401
