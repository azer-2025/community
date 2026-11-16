"""商户端登录与入驻（B2-33、B2-34）：验证码登录、申请入驻、待审核 / 被驳回时改资料和换营业执照、停用后登录失效。

验证码在开发模式下由接口直接返回（D-114）；对象存储换成内存里的字典。
"""

import itertools

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import MerchantUser
from app.rules.merchant import credit_check_char
from app.security import create_merchant_token
from app.storage import client as storage

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
FILES: dict[str, bytes] = {}
PHONES = (f"1370000{n:04d}" for n in itertools.count(1))
CODES = (f"92420105MA4Q{n:05d}" for n in itertools.count(1))


@pytest.fixture
def store(monkeypatch):
    FILES.clear()
    monkeypatch.setattr(storage, "presign_upload", lambda b, key, ct, size: {"url": "mem://", "fields": {"key": key}})
    monkeypatch.setattr(
        storage,
        "inspect",
        lambda b, key: storage.Stored(len(FILES[key]), "image/jpeg", FILES[key][:16]) if key in FILES else None,
    )
    monkeypatch.setattr(storage, "delete", lambda b, key: FILES.pop(key, None))
    monkeypatch.setattr(storage, "temp_link", lambda b, key, expires=0: f"mem://{key}")
    return FILES


@pytest.fixture
def c(store):
    with TestClient(app) as client_:
        yield client_


def credit_code() -> str:
    body = next(CODES)
    return body + credit_check_char(body)


def code_for(c, phone: str, purpose: str) -> str:
    r = c.post("/api/merchant/auth/code", json={"phone": phone, "purpose": purpose})
    assert r.status_code == 200, r.text
    return r.json()["dev_code"]


def application(**changes) -> dict:
    return {
        "name": "测试面馆",
        "credit_code": credit_code(),
        "contact_name": "测试店长",
        "category": "餐饮",
        "store_name": "测试面馆",
        "store_address": "汉阳澍社区北门 9 号",
        "store_hours": "07:00–14:00",
        **changes,
    }


def apply(c, phone: str | None = None, **changes):
    phone = phone or next(PHONES)
    body = {**application(**changes), "phone": phone, "code": code_for(c, phone, "apply")}
    return c.post("/api/merchant/auth/apply", json=body)


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def login(c, phone: str) -> str:
    r = c.post("/api/merchant/auth/login", json={"phone": phone, "code": code_for(c, phone, "login")})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def test_seeded_owner_and_clerk_login(c):
    """演示商户：老街坊早餐铺的店长 13900000101、店员 13900000102（seed/merchant.py）。"""
    me = c.get("/api/merchant/me", headers=bearer(login(c, "13900000101"))).json()
    assert (me["user"]["role"], me["merchant"]["name"], me["merchant"]["usable"]) == ("owner", "老街坊早餐铺", True)
    clerk = c.get("/api/merchant/me", headers=bearer(login(c, "13900000102"))).json()
    assert (clerk["user"]["role_name"], [s["name"] for s in clerk["merchant"]["store_list"]]) == (
        "店员",
        ["老街坊早餐铺"],
    )


def test_code_rules(c):
    r = c.post("/api/merchant/auth/code", json={"phone": "13711112222", "purpose": "login"})
    assert (r.status_code, r.json()["detail"]) == (400, "这个手机号还没有入驻，可以先申请入驻")
    r = c.post("/api/merchant/auth/code", json={"phone": "13900000101", "purpose": "apply"})
    assert (r.status_code, r.json()["detail"]) == (400, "这个手机号已经入驻了，直接登录就行")
    assert c.post("/api/merchant/auth/code", json={"phone": "1390000", "purpose": "login"}).status_code == 422
    r = c.post("/api/merchant/auth/login", json={"phone": "13900000301", "code": "000000"})
    assert (r.status_code, r.json()["detail"]) == (400, "验证码已失效，请重新获取")


def test_apply_then_pending(c):
    phone = next(PHONES)
    r = apply(c, phone, credit_code=" " + credit_code().lower() + " ")
    assert r.status_code == 200, r.text
    me = r.json()["me"]
    assert (me["user"]["role"], me["user"]["phone"]) == ("owner", phone)
    assert (me["merchant"]["status"], me["merchant"]["usable"], me["merchant"]["license_url"]) == (
        "pending",
        False,
        None,
    )
    assert me["merchant"]["credit_code"].isupper()
    # 待审核：能看自己的资料，营销内容这类功能不能用
    token = r.json()["token"]
    assert c.get("/api/merchant/me", headers=bearer(token)).status_code == 200
    r = c.get("/api/merchant/marketing/meta", headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (403, "商户还没通过审核，暂时不能用这个功能")


@pytest.mark.parametrize(
    ("changes", "detail"),
    [
        ({"credit_code": "91350100M000100Y44"}, "统一社会信用代码不对：18 位，看营业执照左上角，最后一位是校验码"),
        ({"category": "网吧"}, "请选择经营类别"),
    ],
)
def test_bad_application(c, changes, detail):
    r = apply(c, **changes)
    assert r.status_code == 422
    assert detail in r.json()["detail"][0]["msg"]


def test_credit_code_taken(c):
    taken = credit_code()
    assert apply(c, credit_code=taken).status_code == 200
    r = apply(c, credit_code=taken)
    assert (r.status_code, r.json()["detail"]) == (400, "这个统一社会信用代码已经入驻过了，请联系物业")


def upload_license(c, token: str) -> dict:
    """店长在商户端传一张营业执照照片（通过审核前要有，D-228），返回商户资料。"""
    form = c.post(
        "/api/merchant/license/uploads",
        json={"filename": "执照.jpg", "content_type": "image/jpeg", "size": len(JPEG)},
        headers=bearer(token),
    ).json()
    FILES[form["fields"]["key"]] = JPEG
    return c.post("/api/merchant/license", json={"file_id": form["id"]}, headers=bearer(token)).json()["merchant"]


def test_rejected_resubmit_and_license(c, store):
    r = apply(c)
    token, mid = r.json()["token"], r.json()["me"]["merchant"]["id"]
    staff = c.post("/api/auth/login", json={"username": "guanjia", "password": "Hys@2026"}).json()["token"]
    c.post(f"/api/merchants/{mid}/review", json={"action": "reject", "reason": "执照看不清"}, headers=bearer(staff))
    me = c.get("/api/merchant/me", headers=bearer(token)).json()["merchant"]
    assert (me["status"], me["reject_reason"]) == ("rejected", "执照看不清")
    # 换营业执照
    assert upload_license(c, token)["license_url"].startswith("mem://")
    # 改资料重新提交 → 待审核
    me = c.put("/api/merchant/application", json=application(name="测试面馆（改）"), headers=bearer(token)).json()
    assert (me["merchant"]["name"], me["merchant"]["status"]) == ("测试面馆（改）", "pending")
    # 通过后不能再在商户端改
    assert c.post(f"/api/merchants/{mid}/review", json={"action": "approve"}, headers=bearer(staff)).status_code == 200
    r = c.put("/api/merchant/application", json=application(), headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (400, "商户现在是「已通过」，资料不能在这里改，请联系物业")


def test_disabled_merchant_logged_out(c):
    r = apply(c)
    token, mid, phone = r.json()["token"], r.json()["me"]["merchant"]["id"], r.json()["me"]["user"]["phone"]
    staff = c.post("/api/auth/login", json={"username": "guanjia", "password": "Hys@2026"}).json()["token"]
    upload_license(c, token)
    assert c.post(f"/api/merchants/{mid}/review", json={"action": "approve"}, headers=bearer(staff)).status_code == 200
    c.post(f"/api/merchants/{mid}/review", json={"action": "disable", "reason": "停业"}, headers=bearer(staff))
    assert c.get("/api/merchant/me", headers=bearer(token)).status_code == 401  # 已登录的下一次请求就失效
    r = c.post("/api/merchant/auth/code", json={"phone": phone, "purpose": "login"})
    assert (r.status_code, r.json()["detail"]) == (400, "这个账号已停用，请联系店长或物业")


def test_clerk_cannot_edit(c):
    with SessionLocal() as db:  # 不再收验证码：同一手机号 60 秒内只能获取一次
        clerk = db.scalar(select(MerchantUser).where(MerchantUser.phone == "13900000102"))
        token = create_merchant_token(clerk.id)
    r = c.put("/api/merchant/application", json=application(), headers=bearer(token))
    assert (r.status_code, r.json()["detail"]) == (403, "只有店长能用这个功能")
