"""企业端（D-106）：验证码登录与选企业（A2-39）、me、管理员管成员和部门（A2-40）；验证码规则（D-114）。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.enterprise import Department, Enterprise, Member
from app.models.phone_code import PhoneCode
from app.rules import phone_code as rules
from app.rules.enterprise import ADMIN, MEMBER
from app.security import create_enterprise_token

ONE, TWO, OFF, CLOSED_ONLY, NOBODY = "19933330001", "19933330002", "19933330003", "19933330004", "19933330009"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def ent(c) -> dict:
    """甲企业：管理员（ONE）、成员（TWO）、停用的（OFF）；乙企业：ONE 也在；丙企业已停用：只有 CLOSED_ONLY。"""
    with SessionLocal() as db:
        a = Enterprise(
            name="企业测试甲", credit_code="91420105ENTTEST001", address="A 座 1201", headcount=30, industry="软件"
        )
        b = Enterprise(name="企业测试乙", credit_code="91420105ENTTEST002")
        z = Enterprise(name="企业测试丙", credit_code="91420105ENTTEST003", active=False)
        db.add_all([a, b, z])
        db.flush()
        dev, ops = Department(enterprise_id=a.id, name="研发部"), Department(enterprise_id=a.id, name="行政部")
        other_dept = Department(enterprise_id=b.id, name="设计部")
        rows = {
            "admin": Member(enterprise_id=a.id, name="甲管理员", phone=ONE, role=ADMIN, department=ops),
            "member": Member(enterprise_id=a.id, name="甲成员", phone=TWO, role=MEMBER, department=dev),
            "off": Member(enterprise_id=a.id, name="甲停用", phone=OFF, active=False),
            "b": Member(enterprise_id=b.id, name="乙成员", phone=ONE, department=other_dept),
            "closed": Member(enterprise_id=z.id, name="丙成员", phone=CLOSED_ONLY),
        }
        db.add_all([dev, ops, other_dept, *rows.values()])
        db.commit()
        out = {k: (m.id, m.enterprise_id) for k, m in rows.items()}
        out |= {"a": a.id, "b_ent": b.id, "dev": dev.id, "ops": ops.id, "other_dept": other_dept.id}
        return out


def auth(ids: tuple[int, int]) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_enterprise_token(*ids)}"}


def earlier(phone: str, by: timedelta, field: str = "created_at") -> None:
    """把这个手机号已发的验证码的时间往前挪（不用真等）。"""
    with SessionLocal() as db:
        for row in db.scalars(select(PhoneCode).where(PhoneCode.phone == phone)):
            setattr(row, field, getattr(row, field) - by)
        db.commit()


def code(c, phone: str) -> str:
    """获取验证码；为了不等 60 秒，先把这个手机号之前的验证码往前挪。"""
    earlier(phone, timedelta(seconds=rules.RESEND_SECONDS))
    r = c.post("/api/enterprise/auth/code", json={"phone": phone})
    assert r.status_code == 200, r.text
    assert r.json()["resend_seconds"] == rules.RESEND_SECONDS
    return r.json()["dev_code"]


def login(c, phone: str, value: str, enterprise_id: int | None = None):
    return c.post("/api/enterprise/auth/login", json={"phone": phone, "code": value, "enterprise_id": enterprise_id})


# ---- 验证码 ----


def test_code_only_for_opened_phones(c, ent):
    for phone in (NOBODY, OFF, CLOSED_ONLY):  # 没开通、成员停用、企业停用
        r = c.post("/api/enterprise/auth/code", json={"phone": phone})
        assert r.status_code == 400
        assert r.json()["detail"].startswith("这个手机号还没有开通企业服务")
    assert c.post("/api/enterprise/auth/code", json={"phone": "1993333000"}).status_code == 422


def test_code_format_resend_and_daily_limit(c, ent, monkeypatch):
    first = code(c, TWO)
    assert len(first) == rules.CODE_DIGITS and first.isdigit()
    r = c.post("/api/enterprise/auth/code", json={"phone": TWO})
    assert r.status_code == 429 and "秒后可以重新获取" in r.json()["detail"]
    second = code(c, TWO)
    if second != first:  # 重新获取后只认最新的一条，旧的输进来算输错
        assert login(c, TWO, first).json()["detail"] == f"验证码不对，还能再试 {rules.WRONG_MAX - 1} 次"
    monkeypatch.setattr(rules, "DAILY_MAX", 3)
    code(c, TWO)  # 今天第 3 次
    earlier(TWO, timedelta(minutes=2))
    r = c.post("/api/enterprise/auth/code", json={"phone": TWO})
    assert r.status_code == 429
    assert r.json()["detail"] == "这个手机号今天已经获取了 3 次验证码，明天再试"


def test_no_code_without_sms_channel(c, ent, monkeypatch):
    """非开发模式：短信通道接好之前直接说发不了，不假装发出去，也不返回验证码（D-114）。"""
    monkeypatch.setattr(config, "DEV_MODE", False)
    r = c.post("/api/enterprise/auth/code", json={"phone": ONE})
    assert r.status_code == 503
    assert "dev_code" not in r.text


def test_wrong_and_expired_code(c, ent):
    value = code(c, TWO)
    wrong = "000000" if value != "000000" else "111111"
    for left in range(rules.WRONG_MAX - 1, 0, -1):
        assert login(c, TWO, wrong).json()["detail"] == f"验证码不对，还能再试 {left} 次"
    assert login(c, TWO, wrong).json()["detail"] == "验证码输错次数太多，已经作废，请重新获取"
    assert login(c, TWO, value).json()["detail"] == "验证码已失效，请重新获取"  # 作废了，对的也不行

    value = code(c, TWO)
    earlier(TWO, timedelta(minutes=rules.VALID_MINUTES, seconds=1), "expires_at")
    assert login(c, TWO, value).json()["detail"] == "验证码已失效，请重新获取"


# ---- 登录 ----


def test_login_one_enterprise(c, ent):
    value = code(c, TWO)
    r = login(c, TWO, value)
    assert r.status_code == 200, r.text
    me = r.json()["me"]
    assert (
        me["member"]["name"] == "甲成员"
        and me["member"]["role_name"] == "成员"
        and me["member"]["department"] == "研发部"
    )
    assert me["enterprise"] == {
        "id": ent["a"],
        "name": "企业测试甲",
        "credit_code": "91420105ENTTEST001",
        "address": "A 座 1201",
        "headcount": 30,
        "industry": "软件",
    }
    token = {"Authorization": f"Bearer {r.json()['token']}"}
    assert c.get("/api/enterprise/me", headers=token).json() == me
    assert login(c, TWO, value).json()["detail"] == "验证码已失效，请重新获取"  # 用过一次就作废


def test_login_choose_enterprise(c, ent):
    """一个手机号在两家企业（另有一家已停用的不算）：先返回让选，验证码先不作废，选好再登录。"""
    value = code(c, ONE)
    r = login(c, ONE, value)
    assert r.json() == {
        "choose": [
            {"enterprise_id": ent["a"], "enterprise": "企业测试甲", "role_name": "管理员"},
            {"enterprise_id": ent["b_ent"], "enterprise": "企业测试乙", "role_name": "成员"},
        ]
    }
    assert login(c, ONE, value, ent["a"] + 999).json()["detail"] == "这个手机号不在这家企业里，或已被停用"
    r = login(c, ONE, value, ent["b_ent"])
    assert r.json()["me"]["member"]["name"] == "乙成员"
    assert c.get("/api/enterprise/me", headers={"Authorization": f"Bearer {r.json()['token']}"}).status_code == 200


def test_other_tokens_rejected(c, ent):
    assert c.get("/api/enterprise/me").status_code == 401
    staff = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
    assert c.get("/api/enterprise/me", headers={"Authorization": f"Bearer {staff}"}).status_code == 401
    assert c.get("/api/auth/me", headers=auth(ent["admin"])).status_code == 401  # 企业端令牌调后台


# ---- 成员与部门（管理员） ----


def test_members_admin_only(c, ent):
    for path in ("/api/enterprise/members",):
        r = c.get(path, headers=auth(ent["member"]))
        assert r.status_code == 403 and r.json()["detail"] == "只有管理员能用这个功能"
    assert c.post("/api/enterprise/departments", json={"name": "x"}, headers=auth(ent["member"])).status_code == 403
    assert c.get("/api/enterprise/departments", headers=auth(ent["member"])).status_code == 200  # 部门列表成员能看

    rows = c.get("/api/enterprise/members", headers=auth(ent["admin"])).json()
    assert [m["name"] for m in rows] == ["甲管理员", "甲成员", "甲停用"]  # 启用的在前、管理员在前；不含别家
    assert rows[0]["phone"] == ONE and rows[2]["active"] is False


def test_add_member_and_login(c, ent):
    admin = auth(ent["admin"])
    body = {"name": "新同事", "phone": "19933330005", "role": "member", "department_id": ent["dev"]}
    r = c.post("/api/enterprise/members", json=body, headers=admin)
    assert r.status_code == 200 and r.json()["department"] == "研发部"
    r = c.post("/api/enterprise/members", json=body, headers=admin)
    assert r.json()["detail"] == "这个手机号已经是成员「新同事」了"
    r = c.post("/api/enterprise/members", json={**body, "phone": OFF}, headers=admin)
    assert r.json()["detail"] == "这个手机号已经是成员「甲停用」了，已停用，可以在列表里重新启用"
    r = c.post(
        "/api/enterprise/members",
        json={**body, "phone": "19933330006", "department_id": ent["other_dept"]},
        headers=admin,
    )
    assert r.json()["detail"] == "没有这个部门"  # 别家企业的部门
    r = c.post("/api/enterprise/members", json={**body, "phone": "19933330006", "role": "boss"}, headers=admin)
    assert r.json()["detail"] == "角色只能是管理员或成员"
    assert login(c, "19933330005", code(c, "19933330005")).json()["me"]["member"]["name"] == "新同事"


def test_update_member(c, ent):
    admin = auth(ent["admin"])
    mid = ent["member"][0]
    r = c.patch(f"/api/enterprise/members/{mid}", json={"department_id": ent["ops"], "role": "admin"}, headers=admin)
    assert (r.json()["department"], r.json()["role_name"]) == ("行政部", "管理员")
    r = c.patch(f"/api/enterprise/members/{mid}", json={"department_id": None, "role": "member"}, headers=admin)
    assert (r.json()["department"], r.json()["role"]) == ("", "member")

    # 停用马上生效：他的令牌不能用了，也收不到登录验证码
    assert c.get("/api/enterprise/me", headers=auth(ent["member"])).status_code == 200
    assert c.patch(f"/api/enterprise/members/{mid}", json={"active": False}, headers=admin).json()["active"] is False
    assert c.get("/api/enterprise/me", headers=auth(ent["member"])).status_code == 401
    assert c.post("/api/enterprise/auth/code", json={"phone": TWO}).status_code == 400
    assert c.patch(f"/api/enterprise/members/{mid}", json={"active": True}, headers=admin).json()["active"] is True

    me = ent["admin"][0]
    for change in ({"active": False}, {"role": "member"}):
        r = c.patch(f"/api/enterprise/members/{me}", json=change, headers=admin)
        assert r.json()["detail"] == "不能停用自己或改自己的角色，请让另一位管理员来改"
    assert c.patch(f"/api/enterprise/members/{me}", json={"name": "甲管理员"}, headers=admin).status_code == 200
    assert c.patch(f"/api/enterprise/members/{ent['b'][0]}", json={"active": False}, headers=admin).status_code == 404
    assert c.patch(f"/api/enterprise/members/{mid}", json={"active": None}, headers=admin).status_code == 400


def test_departments(c, ent):
    admin = auth(ent["admin"])
    rows = c.post("/api/enterprise/departments", json={"name": " 市场部 "}, headers=admin).json()
    assert [(d["name"], d["members"]) for d in rows][-1] == ("市场部", 0)
    market = rows[-1]["id"]
    assert (
        c.post("/api/enterprise/departments", json={"name": "研发部"}, headers=admin).json()["detail"]
        == "已经有「研发部」这个部门了"
    )
    rows = c.patch(f"/api/enterprise/departments/{market}", json={"name": "市场与销售部"}, headers=admin).json()
    assert "市场与销售部" in [d["name"] for d in rows]
    r = c.delete(f"/api/enterprise/departments/{ent['dev']}", headers=admin)
    assert r.json()["detail"] == "「研发部」里还有成员（含已停用的），先把他们调到别的部门"
    rows = c.delete(f"/api/enterprise/departments/{market}", headers=admin).json()
    assert "市场与销售部" not in [d["name"] for d in rows]
    assert c.delete(f"/api/enterprise/departments/{ent['other_dept']}", headers=admin).status_code == 404
