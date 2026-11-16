"""商户入驻审核（B2-34）：列表与筛选、详情、通过 / 驳回 / 停用 / 恢复的状态和原因校验、操作日志、权限。"""

import itertools

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.notify import NotifyMessage
from app.models.staff import OperationLog
from app.models.storage import UPLOAD_DONE, StoredFile
from app.rules.merchant import credit_check_char

PASSWORD = "Hys@2026"
SERIAL = itertools.count(1)


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def headers(c, username: str) -> dict[str, str]:
    token = c.post("/api/auth/login", json={"username": username, "password": PASSWORD}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def mgr(c):
    return headers(c, "guanjia")


def make(status: str = "pending", name: str = "审核测试小店", license: bool = True) -> int:
    """建一家测试商户；license=True 带一张已上传的营业执照照片（通过要先有执照，D-228）。"""
    n = next(SERIAL)
    body = f"92420105MA4T{n:05d}"
    with SessionLocal() as db:
        photo = None
        if license:
            photo = StoredFile(
                service="merchant",
                key=f"test/license-{n}.jpg",
                filename="执照.jpg",
                content_type="image/jpeg",
                size=100,
                uploader="merchant:test",
                status=UPLOAD_DONE,
            )
            db.add(photo)
            db.flush()
        m = Merchant(
            license_file_id=photo.id if photo else None,
            name=f"{name}{n}",
            credit_code=body + credit_check_char(body),
            contact_name="测试店长",
            contact_phone=f"1380000{n:04d}",
            category="餐饮",
            status=status,
            stores=[MerchantStore(name=f"{name}{n}", address="测试地址 1 号", hours="08:00–20:00")],
        )
        db.add(m)
        db.flush()
        db.add(MerchantUser(merchant_id=m.id, phone=m.contact_phone, name="测试店长", role="owner"))
        db.commit()
        return m.id


def review(c, mgr, mid: int, action: str, reason: str = ""):
    return c.post(f"/api/merchants/{mid}/review", json={"action": action, "reason": reason}, headers=mgr)


def test_seeded_merchants(c, mgr):
    """演示数据：3 家已通过、2 家待审核、1 家已驳回；待审核的排在最前面。"""
    r = c.get("/api/merchants", params={"q": "汉阳澍"}, headers=mgr).json()
    assert r["total"] == 0  # q 只查名称、信用代码、联系电话
    r = c.get("/api/merchants", headers=mgr).json()
    counts = r["counts"]  # 本文件别的用例也会建商户，只比下限
    assert counts["approved"] >= 3 and counts["pending"] >= 2 and counts["rejected"] >= 1
    statuses = [m["status"] for m in r["items"]]
    assert statuses == sorted(statuses, key=lambda s: s != "pending")
    fresh = next(m for m in r["items"] if m["name"] == "鲜多多生鲜")
    assert (fresh["stores"], fresh["status_name"]) == (2, "已通过")


def test_filter_and_search(c, mgr):
    mid = make(name="筛选测试面馆")
    r = c.get("/api/merchants", params={"status": "pending", "q": "筛选测试面馆"}, headers=mgr).json()
    assert [m["id"] for m in r["items"]] == [mid]
    assert c.get("/api/merchants", params={"status": "approved", "q": "筛选测试面馆"}, headers=mgr).json()["total"] == 0


def test_detail(c, mgr):
    mid = make(license=False)
    d = c.get(f"/api/merchants/{mid}", headers=mgr).json()
    assert d["license_url"] is None
    assert [s["address"] for s in d["store_list"]] == ["测试地址 1 号"]
    assert [(u["role_name"], u["store"]) for u in d["users"]] == [("店长", None)]
    assert c.get("/api/merchants/999999", headers=mgr).json()["detail"] == "没有这家商户"


def test_approve_then_disable_enable(c, mgr):
    mid = make()
    d = review(c, mgr, mid, "approve").json()
    assert (d["status"], d["reviewer"], d["reject_reason"]) == ("approved", "周管家", "")
    assert review(c, mgr, mid, "disable").json()["detail"] == "请写明停用原因"
    d = review(c, mgr, mid, "disable", "  食品经营许可证过期  ").json()
    assert d["status"] == "disabled"
    assert review(c, mgr, mid, "enable").json()["status"] == "approved"
    with SessionLocal() as db:
        logs = db.scalars(
            select(OperationLog).where(OperationLog.target.like(f"{d['name']}（%")).order_by(OperationLog.id)
        )
        assert [(x.action, x.detail) for x in logs] == [
            ("merchant_approve", "待审核 → 已通过"),
            ("merchant_disable", "已通过 → 已停用：食品经营许可证过期"),
            ("merchant_enable", "已停用 → 已通过"),
        ]


def test_approve_needs_license(c, mgr):
    """没上传营业执照的不能通过，可以驳回让店长补传（docs/rules/merchant.md「后台审核」，D-228）。"""
    mid = make(license=False)
    r = review(c, mgr, mid, "approve")
    assert (r.status_code, r.json()["detail"]) == (
        400,
        "商户还没上传营业执照照片，不能通过；可以驳回让店长在商户端补传",
    )
    assert c.get(f"/api/merchants/{mid}", headers=mgr).json()["status"] == "pending"
    assert review(c, mgr, mid, "reject", "请补传营业执照照片").json()["status"] == "rejected"


def test_reject_needs_reason(c, mgr):
    mid = make()
    assert review(c, mgr, mid, "reject", " ").json()["detail"] == "请写明驳回原因"
    assert review(c, mgr, mid, "reject", "字" * 201).json()["detail"] == "原因不能超过 200 字"
    d = review(c, mgr, mid, "reject", "执照照片看不清").json()
    assert (d["status"], d["reject_reason"]) == ("rejected", "执照照片看不清")
    with SessionLocal() as db:  # 审核结果短信告诉店长（docs/rules/merchant.md「通知」）
        phone = db.get(Merchant, mid).contact_phone
        sms = db.scalars(select(NotifyMessage).where(NotifyMessage.phone == phone)).all()
        assert [m.title for m in sms] == ["入驻审核结果"] and "执照照片看不清" in sms[0].body


@pytest.mark.parametrize(
    ("status", "action", "detail"),
    [
        ("approved", "approve", "商户现在是「已通过」，不能通过"),
        ("rejected", "approve", "商户现在是「已驳回」，不能通过"),
        ("pending", "disable", "商户现在是「待审核」，不能停用"),
        ("approved", "enable", "商户现在是「已通过」，不能恢复"),
        ("pending", "delete", "不认识的审核操作"),
    ],
)
def test_wrong_state(c, mgr, status, action, detail):
    r = review(c, mgr, make(status), action, "原因")
    assert (r.status_code, r.json()["detail"]) == (400, detail)


def test_permissions(c, mgr):
    mid = make()
    for username in ("kefu", "zhuguan", "wangge"):
        h = headers(c, username)
        assert c.get("/api/merchants", headers=h).status_code == 403
        assert review(c, h, mid, "approve").status_code == 403
    assert c.get("/api/merchants").status_code == 401
    assert review(c, headers(c, "admin"), mid, "approve").json()["status"] == "approved"
