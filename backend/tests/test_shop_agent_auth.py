"""网关校验商户令牌（D-216）：商户端 AI 店长对话带商户令牌，agent-auth 解析出商户账号；停用的账号、没通过审核的商户、
假令牌、和居民令牌一起带的都拒绝。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.merchant import MerchantUser
from app.security import create_merchant_token, create_resident_token
from app.services.audit import issue_client

SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def auth(client, token: str, merchant_token: str = "", resident_token: str = "") -> dict:
    body = {"token": token, "merchant_token": merchant_token, "resident_token": resident_token}
    return client.post("/api/internal/platform/agent-auth", json=body, headers=SERVICE).json()


def user(phone: str) -> MerchantUser:
    with SessionLocal() as db:
        return db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))


def test_merchant_token(client):
    with SessionLocal() as db:
        token = issue_client(db, "店长令牌测试", ["hys-shop"])
        resident = db.scalars(select(Resident).where(Resident.activated)).first()
        resident_token = create_resident_token(resident.id, resident.house_id)
    clerk = user("13900000202")
    got = auth(client, token, create_merchant_token(clerk.id))
    assert (got["ok"], got["merchant_user_id"], got["user_id"]) == (True, clerk.id, None)
    assert auth(client, token, "not-a-token") == {
        "ok": False,
        "agent": "店长令牌测试",
        "reason": "商户令牌无效或已过期",
    }
    both = auth(client, token, create_merchant_token(clerk.id), resident_token)
    assert both["reason"] == "居民令牌和商户令牌不能同时带"
    pending = user("13900000401")  # 甜心烘焙：待审核
    assert auth(client, token, create_merchant_token(pending.id))["reason"] == "商户账号已停用或商户还不能使用"
    with SessionLocal() as db:
        db.get(MerchantUser, clerk.id).active = False
        db.commit()
    try:
        assert auth(client, token, create_merchant_token(clerk.id))["ok"] is False
    finally:
        with SessionLocal() as db:
            db.get(MerchantUser, clerk.id).active = True
            db.commit()
