"""生活助手：服务商后台录入（B2-49）与居民端服务列表（B2-50）。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.rules.merchant import credit_check_char
from app.security import create_resident_token

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def staff(c, username="guanjia") -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def mgr(c):
    return staff(c)


@pytest.fixture(scope="module")
def resident(c):
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated)).first()
        return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def body(**changes) -> dict:
    code = "91420105MA4T0000" + "1"
    return {
        "name": "测试保洁公司",
        "short_name": "测试保洁",
        "credit_code": code + credit_check_char(code),
        "owner_name": "测试负责人",
        "owner_phone": "13860009901",
        "service_phone": "027-84009999",
        "categories": ["保洁"],
        "workers": [{"name": "测试阿姨", "phone": "13860009902", "cert": "健康证", "cert_expires": "2027-06-30"}],
        "prices": [{"item": "日常保洁", "price_fen": 4000, "minimum": "2 小时起", "duration_minutes": 120}],
        **changes,
    }


def test_seeded_four_categories(c, mgr):
    r = c.get("/api/life/providers", headers=mgr).json()
    assert r["counts"]["合作中"] >= 3 and r["counts"]["待审核"] >= 1
    assert r["items"][0]["status"] == "待审核"  # 待审核排前面
    cats = {cat for p in r["items"] for cat in p["categories"]}
    assert cats == {"保洁", "家电维修", "搬家", "洗衣"}


def test_create_review_pause(c, mgr):
    p = c.post("/api/life/providers", json=body(), headers=mgr).json()
    assert (p["code"][0], p["status"], p["price_list"][0]["pricing"], p["price_list"][0]["unit"]) == (
        "P",
        "待审核",
        "按小时",
        "元 / 小时",
    )
    assert p["worker_list"][0]["certs"] == [{"name": "健康证", "expires": "2027-06-30"}]
    assert (
        c.post(f"/api/life/providers/{p['id']}/status", json={"to": "合作中"}, headers=mgr).json()["status"] == "合作中"
    )
    r = c.post(f"/api/life/providers/{p['id']}/status", json={"to": "待审核"}, headers=mgr)
    assert (r.status_code, r.json()["detail"]) == (400, "服务商现在是「合作中」，不能改成「待审核」")
    assert c.post(f"/api/life/providers/{p['id']}/status", json={"to": "暂停"}, headers=mgr).json()["status"] == "暂停"


@pytest.mark.parametrize(
    ("changes", "detail"),
    [
        ({"prices": [{"item": "小型搬家", "price_fen": 30000}]}, "「小型搬家」属于搬家，先勾选这个服务大类"),
        ({"prices": [{"item": "上门做饭", "price_fen": 100}]}, "没有「上门做饭」这个服务项目"),
        ({"prices": [{"item": "日常保洁", "price_fen": 4000, "tier": "大户型"}]}, "「日常保洁」是按小时，不用填档位"),
        ({"contract_from": "2027-01-01", "contract_to": "2026-01-01"}, "协议到期日不能早于签约日"),
    ],
)
def test_bad_provider(c, mgr, changes, detail):
    r = c.post("/api/life/providers", json=body(**changes), headers=mgr)
    assert (r.status_code, r.json()["detail"]) == (400, detail)


def test_listing_needs_prices_and_workers(c, mgr):
    p = c.post("/api/life/providers", json=body(workers=[]), headers=mgr).json()
    r = c.post(f"/api/life/providers/{p['id']}/status", json={"to": "合作中"}, headers=mgr)
    assert (r.status_code, r.json()["detail"]) == (400, "做保洁的要先登记至少 1 名服务人员")
    p = c.post("/api/life/providers", json=body(prices=[]), headers=mgr).json()
    r = c.post(f"/api/life/providers/{p['id']}/status", json={"to": "合作中"}, headers=mgr)
    assert (r.status_code, r.json()["detail"]) == (400, "还没有价目，至少录一行才能上架")


def test_bad_credit_code_and_category(c, mgr):
    r = c.post("/api/life/providers", json=body(credit_code="91350100M000100Y44"), headers=mgr)
    assert "统一社会信用代码不对" in r.json()["detail"][0]["msg"]
    r = c.post("/api/life/providers", json=body(categories=["开锁"]), headers=mgr)
    assert "没有这个服务大类：开锁" in r.json()["detail"][0]["msg"]


def test_permissions(c):
    assert c.get("/api/life/providers", headers=staff(c, "kefu")).status_code == 403
    assert c.get("/api/life/providers").status_code == 401


def test_resident_services(c, resident):
    r = c.get("/api/life/services", params={"category": "搬家", "sort": "price_asc"}, headers=resident).json()
    moving = [(x["item"], x["tier"], x["price_fen"]) for x in r["items"]]
    assert moving[:3] == [
        ("小型搬家", "小型面包车", 30000),
        ("小型搬家", "中型面包车", 45000),
        ("小型搬家", "厢式货车", 65000),
    ]
    assert r["items"][0]["provider"]["name"] == "快运搬家" and "owner_phone" not in r["items"][0]["provider"]
    # 只出合作中的：待审核的净衣坊不出现
    laundry = c.get("/api/life/services", params={"category": "洗衣"}, headers=resident).json()
    assert laundry["total"] == 0
    # 同一个项目按价格比：空调清洗 70 元（安达）在 80 元（洁家）前面；贵的在前时反过来
    ac = c.get("/api/life/services", params={"item": "空调清洗", "sort": "price_asc"}, headers=resident).json()["items"]
    assert [x["provider"]["name"] for x in ac][:2] == ["安达家电", "洁家家政"]
    ac = c.get("/api/life/services", params={"item": "空调清洗", "sort": "price_desc"}, headers=resident).json()[
        "items"
    ]
    assert [x["provider"]["name"] for x in ac][-2:] == ["洁家家政", "安达家电"]
    assert c.get("/api/life/services", params={"sort": "cheap"}, headers=resident).status_code == 400
    assert c.get("/api/life/services").status_code == 401
