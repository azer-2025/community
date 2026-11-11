"""生活助手 · 会员权益与券（D-212）：中台把居民身份带给运营端开居民账户，完整手机号不出中台；领券只认令牌里的居民。

运营端用 httpx.MockTransport 假一个，只记下中台发过去什么。运营端那头的规则由 operator/backend/tests/test_hub_account.py 测。
"""

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import OPERATOR_COMMUNITY
from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder
from app.models.houses import Resident
from app.security import create_resident_token
from app.services.operator import OperatorClient, get_operator
from app.timeutil import cn_today

sent: list[httpx.Request] = []


def fake_operator(request: httpx.Request) -> httpx.Response:
    sent.append(request)
    if request.url.path == "/api/open/orders" and request.method == "POST":  # 下单（D-216：待付款的单 + 实付金额）
        no = f"DDB{len(sent):05d}"
        return httpx.Response(201, json={"no": no, "status": "unpaid", "pay_info": {"to_pay": 380.0}})
    return httpx.Response(200, json={"level": "normal", "cards": [], "coupons": []})


@pytest.fixture(scope="module")
def c():
    app.dependency_overrides[get_operator] = lambda: OperatorClient(httpx.MockTransport(fake_operator))
    with TestClient(app) as client_:
        yield client_
    app.dependency_overrides.pop(get_operator)


def _login(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def _resident() -> Resident:
    """一位已激活、没登记老人档案的居民"""
    with SessionLocal() as db:
        with_elder = select(Elder.resident_id).where(Elder.resident_id.is_not(None))
        r = db.scalar(
            select(Resident).where(Resident.activated, Resident.id.not_in(with_elder)).order_by(Resident.id).limit(1)
        )
        r.house.label  # noqa: B018  关会话前把房屋读出来
        return r


@pytest.fixture
def elder():
    """给一位已激活的居民临时登记老人档案（80 岁），测完删掉"""
    r = _resident()
    with SessionLocal() as db:
        e = Elder(house_id=r.house_id, resident_id=r.id, name=r.name, age=80)
        db.add(e)
        db.commit()
        eid = e.id
    yield r
    with SessionLocal() as db:
        db.delete(db.get(Elder, eid))
        db.commit()


def test_benefits_sends_identity_without_full_phone(c):
    r = _resident()
    sent.clear()
    assert c.get("/api/life/benefits", headers=_login(r)).status_code == 200
    req = sent[-1]
    assert req.method == "POST" and req.url.path == "/api/open/residents"
    body = json.loads(req.content)
    assert body == {
        "community": OPERATOR_COMMUNITY,
        "resident_id": r.id,
        "resident": r.name,
        "phone": f"{r.phone[:3]}****{r.phone[-4:]}",
        "address": r.house.label,
        "birth_year": None,
    }
    assert r.phone not in req.content.decode()


def test_elder_carries_birth_year(c, elder):
    r = elder
    c.get("/api/life/benefits", headers=_login(r))
    assert json.loads(sent[-1].content)["birth_year"] == cn_today().year - 80
    # 下单也带同样的身份
    c.post(
        "/api/life/orders",
        json={"service": "深度保洁", "appointment_at": "2026-11-11T10:00:00+08:00"},
        headers=_login(r),
    )
    body = json.loads(sent[-1].content)
    assert body["birth_year"] == cn_today().year - 80 and body["service"] == "深度保洁"


def test_catalog_and_claim_scoped_to_token(c):
    r = _resident()
    c.get("/api/life/services", headers=_login(r))
    assert sent[-1].url.params["resident_id"] == str(r.id)
    c.post("/api/life/coupons/7/claim", json={"resident_id": 999}, headers=_login(r))
    assert sent[-1].url.path == "/api/open/coupons/7/claim"
    assert json.loads(sent[-1].content) == {"resident_id": r.id}  # 只认令牌里的居民
    sent.clear()
    assert c.post("/api/life/coupons/7/claim").status_code == 401
    assert c.get("/api/life/benefits").status_code == 401
    assert sent == []
