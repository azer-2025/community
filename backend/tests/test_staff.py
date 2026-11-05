"""后台账号安全（B2-05、B2-06、B2-09～B2-11）、操作日志（B2-07、B2-08）、网格员角色（B2-63）。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.staff import Staff
from app.rules.staff import LOGIN_MAX_FAILURES
from app.timeutil import utcnow

PASSWORD = "Hys@2026"


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def login(c: TestClient, username: str, password: str = PASSWORD):
    return c.post("/api/auth/login", json={"username": username, "password": password})


def as_(c: TestClient, username: str) -> dict[str, str]:
    return bearer(login(c, username).json()["token"])


def new_staff(c: TestClient, username: str, role: str = "cs", password: str = "Init1234") -> dict:
    r = c.post(
        "/api/staff",
        json={"username": username, "name": f"测试{username}", "role": role, "password": password},
        headers=as_(c, "admin"),
    )
    assert r.status_code == 200, r.text
    return r.json()


def first_change(c: TestClient, username: str, old: str, new: str):
    return c.post("/api/auth/first-password", json={"username": username, "old_password": old, "new_password": new})


def logs(c: TestClient, **params) -> list[dict]:
    r = c.get("/api/staff/logs", params=params, headers=as_(c, "admin"))
    assert r.status_code == 200
    return r.json()["items"]


@pytest.mark.parametrize(
    ("password", "message"),
    [("Ab1", "密码至少 8 位"), ("abcdefgh", "密码要同时有字母和数字"), ("12345678", "密码要同时有字母和数字")],
)
def test_weak_password_rejected(c, password, message):
    r = c.post(
        "/api/staff",
        json={"username": "weak", "name": "弱密码", "role": "cs", "password": password},
        headers=as_(c, "admin"),
    )
    assert r.status_code == 400 and r.json()["detail"] == message


def test_new_account_must_change_password_first(c):
    staff = new_staff(c, "first01")
    assert staff["must_change_password"] is True
    r = login(c, "first01", "Init1234")
    assert r.status_code == 200 and r.json() == {"must_change_password": True}  # 不发令牌
    assert first_change(c, "first01", "Init1234", "short").json()["detail"] == "密码至少 8 位"
    assert first_change(c, "first01", "Init1234", "Init1234").json()["detail"] == "新密码不能和原密码相同"
    assert first_change(c, "first01", "wrong999", "Mine5678").status_code == 400
    r = first_change(c, "first01", "Init1234", "Mine5678")
    assert r.status_code == 200
    assert c.get("/api/auth/me", headers=bearer(r.json()["token"])).json()["username"] == "first01"
    assert "token" in login(c, "first01", "Mine5678").json()
    assert first_change(c, "first01", "Mine5678", "Again5678").json()["detail"] == "这个账号不需要改密码，请直接登录"
    assert logs(c, action="password_change", q="first01")[0]["detail"] == "首次登录改密码"


def test_admin_reset_password(c):
    staff = new_staff(c, "reset01")
    first_change(c, "reset01", "Init1234", "Mine5678")
    admin = as_(c, "admin")
    assert c.post(f"/api/staff/{staff['id']}/password", json={"password": "weakweak"}, headers=admin).status_code == 400
    r = c.post(f"/api/staff/{staff['id']}/password", json={"password": "Temp2468"}, headers=admin)
    assert r.status_code == 200 and r.json()["must_change_password"] is True
    assert login(c, "reset01", "Mine5678").status_code == 400  # 旧密码不能用了
    assert login(c, "reset01", "Temp2468").json() == {"must_change_password": True}
    r = first_change(c, "reset01", "Temp2468", "Mine9999")
    assert c.get("/api/tickets", headers=bearer(r.json()["token"])).status_code == 200  # 重置后能登录、能用
    me = c.get("/api/auth/me", headers=admin).json()
    assert c.post(f"/api/staff/{me['id']}/password", json={"password": "Temp2468"}, headers=admin).status_code == 400
    assert logs(c, action="password_reset", q="reset01")[0]["staff"] == "平台管理员"


def test_change_own_password_checks_rule(c):
    new_staff(c, "own01")
    token = first_change(c, "own01", "Init1234", "Mine5678").json()["token"]
    change = lambda old, new: c.post(  # noqa: E731
        "/api/auth/password", json={"old_password": old, "new_password": new}, headers=bearer(token)
    )
    assert change("wrong999", "Next5678").json()["detail"] == "原密码不正确"
    assert change("Mine5678", "nextnext").json()["detail"] == "密码要同时有字母和数字"
    assert change("Mine5678", "Next5678").status_code == 200
    assert "token" in login(c, "own01", "Next5678").json()


def test_disabled_account_token_stops_working_at_once(c):
    staff = new_staff(c, "off01", role="manager")
    token = first_change(c, "off01", "Init1234", "Mine5678").json()["token"]
    assert c.get("/api/houses", headers=bearer(token)).status_code == 200
    body = {"name": staff["name"], "role": "manager", "phone": "", "active": False}
    assert c.put(f"/api/staff/{staff['id']}", json=body, headers=as_(c, "admin")).status_code == 200
    assert c.get("/api/houses", headers=bearer(token)).status_code == 401  # 已发出的令牌下一次请求就失效
    assert login(c, "off01", "Mine5678").status_code == 400
    assert logs(c, action="staff_disable", q="off01")


def test_reset_password_revokes_signed_in_token(c):
    staff = new_staff(c, "revoke01")
    token = first_change(c, "revoke01", "Init1234", "Mine5678").json()["token"]
    other = login(c, "revoke01", "Mine5678").json()["token"]  # 另一台电脑上也登录着
    assert c.get("/api/tickets", headers=bearer(token)).status_code == 200
    r = c.post(f"/api/staff/{staff['id']}/password", json={"password": "Temp2468"}, headers=as_(c, "admin"))
    assert r.status_code == 200
    for old in (token, other):
        assert c.get("/api/tickets", headers=bearer(old)).status_code == 401
    fresh = first_change(c, "revoke01", "Temp2468", "Mine9999").json()["token"]
    assert c.get("/api/tickets", headers=bearer(fresh)).status_code == 200


def test_enable_again_does_not_revive_old_token(c):
    staff = new_staff(c, "revive01", role="manager")
    token = first_change(c, "revive01", "Init1234", "Mine5678").json()["token"]
    admin = as_(c, "admin")
    body = {"name": staff["name"], "role": "manager", "phone": ""}
    assert c.put(f"/api/staff/{staff['id']}", json={**body, "active": False}, headers=admin).status_code == 200
    assert c.put(f"/api/staff/{staff['id']}", json={**body, "active": True}, headers=admin).status_code == 200
    assert c.get("/api/houses", headers=bearer(token)).status_code == 401
    fresh = login(c, "revive01", "Mine5678").json()["token"]
    assert c.get("/api/houses", headers=bearer(fresh)).status_code == 200
    # 只改姓名、手机号不影响已登录的人
    assert (
        c.put(f"/api/staff/{staff['id']}", json={**body, "name": "改名", "active": True}, headers=admin).status_code
        == 200
    )
    assert c.get("/api/houses", headers=bearer(fresh)).status_code == 200


def test_change_own_password_keeps_session(c):
    new_staff(c, "own02")
    token = first_change(c, "own02", "Init1234", "Mine5678").json()["token"]
    r = c.post(
        "/api/auth/password", json={"old_password": "Mine5678", "new_password": "Next5678"}, headers=bearer(token)
    )
    assert r.status_code == 200
    assert c.get("/api/auth/me", headers=bearer(token)).status_code == 200


def test_token_without_version_rejected(c):
    from app.security import _STAFF_KEY, _issue

    staff_id = c.get("/api/auth/me", headers=as_(c, "admin")).json()["id"]
    old = _issue({"sub": staff_id}, 1, _STAFF_KEY)  # 加令牌版本之前签发的格式
    assert c.get("/api/auth/me", headers=bearer(old)).status_code == 401


def test_lock_after_five_wrong_passwords(c):
    staff = new_staff(c, "lock01")
    first_change(c, "lock01", "Init1234", "Mine5678")
    for i in range(1, LOGIN_MAX_FAILURES):
        assert (
            login(c, "lock01", "bad").json()["detail"]
            == f"账号或密码不正确，再输错 {LOGIN_MAX_FAILURES - i} 次账号将锁定"
        )
    assert "已锁定，请 10 分钟后再试" in login(c, "lock01", "bad").json()["detail"]
    assert "已锁定" in login(c, "lock01", "Mine5678").json()["detail"]  # 锁定期间密码对了也不行
    rows = {s["username"]: s for s in c.get("/api/staff", headers=as_(c, "admin")).json()}
    assert rows["lock01"]["locked"] is True
    with SessionLocal() as db:  # 锁定时间到了
        db.scalar(select(Staff).where(Staff.username == "lock01")).locked_until = utcnow() - timedelta(seconds=1)
        db.commit()
    assert "token" in login(c, "lock01", "Mine5678").json()
    for _ in range(LOGIN_MAX_FAILURES):
        login(c, "lock01", "bad")
    c.post(f"/api/staff/{staff['id']}/password", json={"password": "Temp2468"}, headers=as_(c, "admin"))
    assert login(c, "lock01", "Temp2468").json() == {"must_change_password": True}  # 重置密码一并解锁


def test_success_resets_failed_count(c):
    new_staff(c, "count01")
    first_change(c, "count01", "Init1234", "Mine5678")
    for _ in range(LOGIN_MAX_FAILURES - 1):
        login(c, "count01", "bad")
    assert "token" in login(c, "count01", "Mine5678").json()
    assert login(c, "count01", "bad").json()["detail"].endswith(f"再输错 {LOGIN_MAX_FAILURES - 1} 次账号将锁定")


def test_operations_logged(c):
    sup = as_(c, "zhuguan")
    house = c.get("/api/houses/options", headers=sup).json()[0]
    ticket = c.post(
        "/api/tickets",
        json={"house_id": house["id"], "category": "水电", "urgency": "normal", "title": "操作日志测试"},
        headers=sup,
    ).json()
    workers = c.get(f"/api/tickets/{ticket['id']}/candidates", headers=sup).json()
    first, second = (workers["recommended"] + workers["others"])[:2]
    c.post(f"/api/tickets/{ticket['id']}/assign", json={"worker_id": first["id"]}, headers=sup)
    c.post(f"/api/tickets/{ticket['id']}/assign", json={"worker_id": second["id"], "note": "师傅请假"}, headers=sup)
    c.post(f"/api/tickets/{ticket['id']}/status", json={"status": "closed", "note": "居民自行修好"}, headers=sup)
    got = {x["action"]: x for x in logs(c, q=ticket["no"])}
    assert got["ticket_assign"]["detail"] == first["name"]
    assert got["ticket_reassign"]["detail"] == f"{first['name']} → {second['name']}；师傅请假"
    assert got["ticket_close"]["detail"] == "居民自行修好"
    assert got["ticket_close"]["staff"] == "陈主管" and got["ticket_close"]["ip"] == "testclient"
    assert got["ticket_close"]["action_name"] == "关闭工单"

    duty = as_(c, "zhiban")
    alert = c.post("/api/dev/sos", json={}, headers=duty).json()
    c.post(f"/api/alerts/{alert['id']}/handle", json={"outcome": "误触", "note": "老人说按错了"}, headers=duty)
    assert logs(c, action="alert_handle", q=f"#{alert['id']} ")[0]["detail"] == "误触；老人说按错了"

    mgr = as_(c, "guanjia")
    assert c.get("/api/export/data/tickets?format=csv", headers=mgr).status_code == 200
    assert logs(c, action="export")[0]["staff"] == "周管家"


def test_logs_admin_only_and_paged(c):
    assert c.get("/api/staff/logs", headers=as_(c, "guanjia")).status_code == 403
    r = c.get("/api/staff/logs?size=2", headers=as_(c, "admin")).json()
    assert len(r["items"]) == 2 and r["total"] >= 2 and r["actions"]["ticket_close"] == "关闭工单"


def test_grid_role_logs_in_and_sees_own_visits(c):
    grid = as_(c, "wangge")
    assert c.get("/api/auth/me", headers=grid).json()["role_name"] == "网格员"
    mine = c.get("/api/grid/visits", headers=grid).json()
    assert mine["total"] == 8 and all(v["staff"] == "孙网格" for v in mine["items"])
    todo = c.get("/api/grid/visits?scope=todo", headers=grid).json()
    assert todo["total"] == mine["todo"] == 3
    days = [v["follow_up_on"] for v in todo["items"]]
    assert days == sorted(days) and sum(v["overdue"] for v in todo["items"]) == 2
    assert c.get("/api/grid/visits", headers=as_(c, "guanjia")).status_code == 200
    assert c.get("/api/grid/visits", headers=as_(c, "kefu")).status_code == 403
    assert c.get("/api/tickets", headers=grid).status_code == 403


def test_password_rule_public(c):
    assert c.get("/api/auth/password-rule").json() == {
        "min_length": 8,
        "max_length": 64,
        "text": "8～64 位，同时有字母和数字",
    }
