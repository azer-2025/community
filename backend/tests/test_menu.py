"""服务菜单：中台校验居民 / 商户身份后，用 OPERATOR_COMMUNITY 现取运营端 /api/open/menu，原样给出 key 和开关。

运营端在这里用 httpx.MockTransport 假一个；开关怎么存、家庭类不下发商户端由 operator/backend/tests/test_menu.py 测。
"""

import importlib.util
import re
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import OPERATOR_COMMUNITY, OPERATOR_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantUser
from app.security import create_merchant_token, create_resident_token
from app.services.operator import OperatorClient, get_operator

sent: list[httpx.Request] = []
MENU = {
    "resident": [{"key": "ledger", "on": False}, {"key": "health", "on": True}],
    "merchant": [{"key": "coupons", "on": True}, {"key": "orders", "on": False}],
}


def fake_operator(request: httpx.Request) -> httpx.Response:
    sent.append(request)
    if request.headers.get("authorization") != f"Bearer {OPERATOR_TOKEN}":
        return httpx.Response(401, json={"detail": "令牌不对"})
    app_ = request.url.params["app"]
    return httpx.Response(200, json={"app": app_, "community": request.url.params["community"], "items": MENU[app_]})


def down(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("连不上", request=request)


@pytest.fixture
def c():
    app.dependency_overrides[get_operator] = lambda: OperatorClient(httpx.MockTransport(fake_operator))
    with TestClient(app) as client_:
        yield client_
    app.dependency_overrides.pop(get_operator)


def resident() -> dict[str, str]:
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated)).first()
        return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def merchant() -> dict[str, str]:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000101"))  # 演示数据：早餐铺店长
        return {"Authorization": f"Bearer {create_merchant_token(u.id)}"}


def test_resident_menu(c):
    sent.clear()
    r = c.get("/api/resident/menu", headers=resident())
    assert r.status_code == 200 and r.json() == {"items": MENU["resident"]}
    assert dict(sent[-1].url.params) == {"app": "resident", "community": OPERATOR_COMMUNITY}
    assert sent[-1].url.path == "/api/open/menu"


def test_merchant_menu(c):
    r = c.get("/api/merchant/menu", headers=merchant())
    assert r.status_code == 200 and r.json() == {"items": MENU["merchant"]}
    assert dict(sent[-1].url.params) == {"app": "merchant", "community": OPERATOR_COMMUNITY}


def test_needs_login_and_right_token(c):
    sent.clear()
    assert c.get("/api/resident/menu").status_code == 401
    assert c.get("/api/merchant/menu").status_code == 401
    assert c.get("/api/resident/menu", headers=merchant()).status_code == 401  # 商户令牌调不了居民接口
    assert c.get("/api/merchant/menu", headers=resident()).status_code == 401
    assert sent == []


def test_operator_down_is_502(c):
    app.dependency_overrides[get_operator] = lambda: OperatorClient(httpx.MockTransport(down))
    r = c.get("/api/resident/menu", headers=resident())
    assert r.status_code == 502 and r.json()["code"] == "upstream_error"
    assert c.get("/api/merchant/menu", headers=merchant()).status_code == 502


ROOT = Path(__file__).resolve().parents[2]


def test_merchant_entry_keys_match_operator_catalog():
    """商户端「经营」页入口的 key（shell/ui.tsx 的 BIZ_GROUPS）和运营端服务目录里下发到商户端的一一对应"""
    spec = importlib.util.spec_from_file_location("operator_rules", ROOT / "operator" / "backend" / "app" / "rules.py")
    op = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(op)
    ui = (ROOT / "web" / "merchant" / "src" / "shell" / "ui.tsx").read_text(encoding="utf-8")
    keys = re.findall(r"\bkey: '(\w+)'", ui.split("export const BIZ_GROUPS")[1])
    assert len(keys) == len(set(keys))
    assert set(keys) == {k for k, (_, _, apps) in op.MENU_SERVICES.items() if "merchant" in apps}
