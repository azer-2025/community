"""生活助手居民端（D-115）：中台校验居民身份，带着居民编号、称呼、房屋转调运营端开放接口。

运营端在这里用 httpx.MockTransport 假一个：只记下中台发过去什么、按约定的格式回什么。
运营端那头的规则（能不能下单、谁的单）由 operator/backend/tests/test_hubapi.py 测。
"""

import json

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import OPERATOR_COMMUNITY, OPERATOR_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.security import create_resident_token
from app.services.operator import OperatorClient, get_operator

sent: list[httpx.Request] = []


def fake_operator(request: httpx.Request) -> httpx.Response:
    sent.append(request)
    if request.headers.get("authorization") != f"Bearer {OPERATOR_TOKEN}":
        return httpx.Response(401, json={"detail": "令牌不对"})
    path = request.url.path
    if path == "/api/open/catalog":
        return httpx.Response(200, json={"community": OPERATOR_COMMUNITY, "categories": ["家政保洁"], "items": []})
    if path == "/api/open/orders" and request.method == "POST":
        body = json.loads(request.content)
        if body["service"] == "开锁上门":
            return httpx.Response(400, json={"detail": "澍园小区还没有入驻的开锁换锁服务商，居民端下不了这个单"})
        return httpx.Response(
            201, json={"no": "DD2611100001", "status": "unpaid", "pay_info": {"to_pay": 150.0}, **body}
        )
    if path == "/api/open/orders":
        return httpx.Response(200, json={"items": [], "params": dict(request.url.params)})
    if path == "/api/open/orders/DD0/urge":
        return httpx.Response(404, json={"detail": "没有这个订单"})
    if path == "/api/open/boom":
        return httpx.Response(500, text="Internal Server Error")
    return httpx.Response(200, json={"path": path, "params": dict(request.url.params)})


@pytest.fixture(scope="module")
def c():
    app.dependency_overrides[get_operator] = lambda: OperatorClient(httpx.MockTransport(fake_operator))
    with TestClient(app) as client_:
        yield client_
    app.dependency_overrides.pop(get_operator)


@pytest.fixture(scope="module")
def me():
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated)).first()
        return r.id, r.name, r.house.label, {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def test_needs_resident(c):
    sent.clear()
    assert c.get("/api/life/services").status_code == 401
    assert (
        c.post(
            "/api/life/orders", json={"service": "深度保洁", "appointment_at": "2026-11-11T10:00:00+08:00"}
        ).status_code
        == 401
    )
    assert sent == []  # 没登录的请求不会转到运营端


def test_catalog_for_this_community(c, me):
    r = c.get("/api/life/services", headers=me[3])
    assert r.status_code == 200 and r.json()["community"] == OPERATOR_COMMUNITY
    assert sent[-1].url.params["community"] == OPERATOR_COMMUNITY


def test_order_carries_resident_from_token(c, me):
    rid, name, label, headers = me
    r = c.post(
        "/api/life/orders",
        json={"service": "深度保洁", "appointment_at": "2026-11-11T10:00:00+08:00", "resident_id": 999},
        headers=headers,
    )
    assert r.status_code == 201, r.text
    body = json.loads(sent[-1].content)
    # 居民是谁只看令牌，请求里塞的 resident_id 不管用
    assert (body["resident_id"], body["resident"], body["address"]) == (rid, name, label)
    assert body["community"] == OPERATOR_COMMUNITY and body["appointment_at"].startswith("2026-11-11T10:00:00")
    # 先付款后派单（D-216）：运营端出待付款的单，中台按它算好的实付建支付单
    assert body["pay_first"] is True and r.json()["pay"]["amount_fen"] == 15000


def test_list_and_act_scoped_to_resident(c, me):
    rid, _, _, headers = me
    assert c.get("/api/life/orders", headers=headers).json()["items"] == []
    assert dict(sent[-1].url.params) == {"resident_id": str(rid)}
    assert c.get("/api/life/orders/DD1", headers=headers).json()["params"] == {"resident_id": str(rid)}
    r = c.post("/api/life/orders/DD1/rate", json={"stars": 5, "reason": "很好"}, headers=headers)
    assert r.json()["path"] == "/api/open/orders/DD1/rate"
    assert json.loads(sent[-1].content) == {"resident_id": rid, "reason": "很好", "passed": True, "stars": 5}


def test_operator_errors_pass_through(c, me):
    headers = me[3]
    r = c.post(
        "/api/life/orders", json={"service": "开锁上门", "appointment_at": "2026-11-11T10:00:00+08:00"}, headers=headers
    )
    assert r.status_code == 400 and "下不了这个单" in r.json()["detail"]
    r = c.post("/api/life/orders/DD0/urge", json={}, headers=headers)
    assert r.status_code == 404 and r.json()["detail"] == "没有这个订单"


def test_operator_down_is_502():
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("连接被拒绝", request=request)

    with pytest.raises(HTTPException) as e:
        OperatorClient(httpx.MockTransport(down)).call("GET", "/catalog")
    assert e.value.status_code == 502 and "运营平台连不上" in e.value.detail
    with pytest.raises(HTTPException) as e:
        OperatorClient(httpx.MockTransport(fake_operator)).call("GET", "/boom")
    assert e.value.status_code == 502
