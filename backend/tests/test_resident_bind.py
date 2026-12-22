"""居民绑定房屋（A3-10～A3-19，D-128）：发验证码、逐级选房、和台账核对、失败 5 次锁 1 小时、再添一套房、
身份 MCP 用的内部接口（get_current_resident、list_my_houses、没绑定返回 not_bound）。验证码开发模式下由接口直接返回。"""

import itertools
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from workflow_helpers import manager

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.models.phone_code import PhoneCode
from app.models.resident import ResidentBindFail
from app.models.resident_family import FamilyInvitation
from app.routers import resident_family
from app.rules import eldercare as eldercare_rules
from app.rules import resident as rules
from app.security import create_resident_token
from app.services import eldercare, notify_providers
from app.timeutil import utcnow

PHONES = (f"1360000{n:04d}" for n in itertools.count(1))
SERIAL = itertools.count(1)
SERVICE = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture
def ledger():
    """一栋新楼：2 个单元，1 单元 3 套房（0201、0101、1001，故意乱序）、2 单元 1 套；台账里 0101 登记了业主和家属，
    业主在 2 单元那套也登记了（同一个手机号），都还没绑定。"""
    n = next(SERIAL)
    owner, family = next(PHONES), next(PHONES)
    with SessionLocal() as db:
        b = Building(name=f"绑{n}栋")
        db.add(b)
        db.flush()
        houses = {}
        for unit, room in [("1", "0201"), ("1", "0101"), ("1", "1001"), ("2", "0301")]:
            h = House(building_id=b.id, unit=unit, room=room)
            db.add(h)
            db.flush()
            houses[(unit, room)] = h.id
        a = houses[("1", "0101")]
        db.add_all(
            [
                Resident(house_id=a, name="钱绑定", phone=owner, relation="业主"),
                Resident(house_id=a, name="孙绑定", phone=family, relation="家属"),
                Resident(house_id=houses[("2", "0301")], name="钱绑定", phone=owner, relation="业主"),
            ]
        )
        db.commit()
        return {"building": b.id, "name": b.name, "houses": houses, "owner": owner, "family": family}


def code_for(c, phone: str) -> str:
    r = c.post("/api/resident/phone-code", json={"phone": phone})
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["cooldown_seconds"], body["expires_in_seconds"]) == (60, 300)
    assert len(body["dev_code"]) == 6
    return body["dev_code"]


def approve(c, phone, house):
    headers = manager()
    apps = c.get("/api/property/houses", headers=headers).json()
    key = next(a["id"] for a in apps if a["phone"] == phone and a["status"] == "pending")
    assert c.post(f"/api/property/houses/{key}", headers=headers, json={"ok": True}).status_code == 200


def bind(c, ledger, name="钱绑定", phone=None, room=("1", "0101"), code=None):
    phone = phone or ledger["owner"]
    code = code or code_for(c, phone)
    data = {"name": name, "phone": phone, "code": code, "house_id": ledger["houses"][room]}
    r = c.post("/api/resident/bind", json=data)
    if r.json().get("pending"):
        assert "token" not in r.json()
        approve(c, phone, data["house_id"])
        with SessionLocal() as db:
            for old in db.scalars(select(PhoneCode).where(PhoneCode.phone == phone, PhoneCode.used_at.is_not(None))):
                old.created_at -= timedelta(minutes=2)
            db.commit()
        return c.post("/api/resident/bind", json={**data, "code": code_for(c, phone)})
    return r


def test_options_level_by_level(c, ledger):
    r = c.get("/api/resident/houses/options")
    assert r.json()["level"] == "building" and r.json()["property_phone"] == rules.PROPERTY_PHONE
    assert {"id": ledger["building"], "name": ledger["name"]} in r.json()["options"]
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"]})
    assert r.json()["level"] == "unit"
    assert r.json()["options"] == [{"id": "1", "name": "1单元"}, {"id": "2", "name": "2单元"}]
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"], "unit": "1"})
    assert r.json()["level"] == "room"
    rooms = r.json()["options"]
    assert [o["name"] for o in rooms] == ["0101", "0201", "1001"]  # 试点楼的房号全都选得到，按房号排
    assert all(set(o) == {"id", "name"} for o in rooms)  # 只给房号，不给住户


def test_options_errors(c, ledger):
    r = c.get("/api/resident/houses/options", params={"building_id": 99999999})
    assert (r.status_code, r.json()["message"]) == (404, "没有这个楼栋")
    r = c.get("/api/resident/houses/options", params={"building_id": ledger["building"], "unit": "9"})
    assert r.status_code == 404 and "没有9单元" in r.json()["message"]
    r = c.get("/api/resident/houses/options", params={"unit": "1"})
    assert r.status_code == 400


def test_code_cooldown(c):
    phone = next(PHONES)
    code_for(c, phone)
    r = c.post("/api/resident/phone-code", json={"phone": phone})
    assert r.status_code == 429 and r.json()["code"] == "too_many_requests"
    r = c.post("/api/resident/phone-code", json={"phone": "123"})
    assert (r.status_code, r.json()["message"]) == (400, "手机号要填 11 位、1 开头的数字")


def test_bind_success_activates_and_issues_token(c, ledger):
    r = bind(c, ledger, name=" 钱绑定 ")  # 前后空格不算
    assert r.status_code == 200, r.text
    body = r.json()
    me = body["resident"]
    assert me["bound"] and me["relation"] == "业主" and me["phone"].startswith(ledger["owner"][:3])
    assert "****" in me["phone"] and me["house"]["address"] == f"{ledger['name']}1单元0101"
    assert body["expires_at"].endswith("+08:00")
    # 令牌能用
    r = c.get("/api/notify/inbox", headers={"Authorization": f"Bearer {body['token']}"})
    assert r.status_code == 200
    with SessionLocal() as db:
        assert db.get(Resident, me["id"]).activated
    # 验证码用过就作废
    r = c.post(
        "/api/resident/bind",
        json={
            "name": "孙绑定",
            "phone": ledger["owner"],
            "code": "000000",
            "house_id": ledger["houses"][("1", "0101")],
        },
    )
    assert r.status_code == 400


def test_mismatch_gives_property_phone_and_locks_after_five(c, ledger):
    code = code_for(c, ledger["owner"])
    for left in range(rules.BIND_FAIL_MAX - 1, -1, -1):
        r = bind(c, ledger, name="钱不对", code=code)
        assert r.status_code == 409 and r.json()["code"] == "conflict"
        assert rules.PROPERTY_PHONE in r.json()["message"]
        assert (f"还能再试 {left} 次" if left else "1 小时后再试") in r.json()["message"]
    # 第 6 次：名字对了也先不让试，发验证码也不行
    r = bind(c, ledger, code=code)
    assert r.status_code == 429 and rules.PROPERTY_PHONE in r.json()["message"]
    assert c.post("/api/resident/phone-code", json={"phone": ledger["owner"]}).status_code == 429
    # 1 小时以前的不算
    with SessionLocal() as db:
        for f in db.scalars(select(ResidentBindFail).where(ResidentBindFail.phone == ledger["owner"])):
            f.created_at -= rules.BIND_FAIL_WINDOW + timedelta(minutes=1)
        db.commit()
    assert bind(c, ledger, code=code).status_code == 200


def test_wrong_house_or_other_persons_phone(c, ledger):
    code = code_for(c, ledger["owner"])
    assert bind(c, ledger, room=("1", "0201"), code=code).status_code == 409  # 房号不对
    r = bind(c, ledger, name="孙绑定", code=code)  # 名字是家属的，手机号是业主的
    assert r.status_code == 409
    r = bind(c, ledger, name="孙绑定", phone=ledger["family"])
    assert r.status_code == 200 and r.json()["resident"]["relation"] == "家属"  # 身份取台账


def test_wrong_code(c, ledger):
    code_for(c, ledger["owner"])
    r = bind(c, ledger, code="000000")
    assert r.status_code == 400 and "验证码" in r.json()["message"]
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": ledger["houses"][("1", "0101")]})
    assert (r.status_code, r.json()["message"]) == (400, "请填验证码")


def test_add_second_house_without_code(c, ledger):
    token = bind(c, ledger).json()["token"]
    auth = {"Authorization": f"Bearer {token}"}
    house2 = ledger["houses"][("2", "0301")]
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers=auth)
    assert r.status_code == 200, r.text
    assert r.json() == {"pending": True}
    approve(c, ledger["owner"], house2)
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers=auth)
    assert r.json()["resident"]["house"]["id"] == house2
    # 别人的房：用的是自己已绑定的手机号核对，对不上
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": ledger["houses"][("1", "0201")]}, headers=auth)
    assert r.status_code == 409
    r = c.post("/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers={"Authorization": "Bearer x"})
    assert r.status_code == 401


# ---- 身份 MCP 的内部接口 ----


def test_internal_me_and_houses(c, ledger):
    me = bind(c, ledger).json()["resident"]
    house2 = ledger["houses"][("2", "0301")]
    q = {"resident_id": me["id"], "house_id": me["house"]["id"]}
    r = c.get("/api/internal/resident/me", params=q, headers=SERVICE)
    assert r.json() == {
        "bound": True,
        "name": "钱绑定",
        "phone_tail": ledger["owner"][-4:],
        "relation": "业主",
        "house": me["house"],
        "house_count": 1,
    }
    token = create_resident_token(me["id"], me["house"]["id"])
    c.post(
        "/api/resident/bind", json={"name": "钱绑定", "house_id": house2}, headers={"Authorization": f"Bearer {token}"}
    )
    approve(c, ledger["owner"], house2)
    assert c.get("/api/internal/resident/me", params=q, headers=SERVICE).json()["house_count"] == 2
    houses = c.get("/api/internal/resident/houses", params=q, headers=SERVICE).json()["houses"]
    assert [(h["id"], h["current"], h["relation"]) for h in houses] == [
        (me["house"]["id"], True, "业主"),
        (house2, False, "业主"),
    ]


def test_internal_not_bound(c, ledger):
    with SessionLocal() as db:
        r = db.scalar(select(Resident).where(Resident.phone == ledger["family"]))
        q = {"resident_id": r.id, "house_id": r.house_id}
    me = c.get("/api/internal/resident/me", params=q, headers=SERVICE).json()
    assert me == {"bound": False, "message": rules.NOT_BOUND_TEXT, "link": rules.BIND_PATH}
    r = c.get("/api/internal/resident/houses", params=q, headers=SERVICE)
    assert r.status_code == 403
    assert r.json() == {"code": "not_bound", "message": rules.NOT_BOUND_TEXT, "detail": rules.NOT_BOUND_TEXT}
    # 只认服务令牌
    assert c.get("/api/internal/resident/me", params=q).status_code == 401


def auth_for(body):
    return {"Authorization": f"Bearer {body['token']}"}


def login_code(c, phone):
    return c.post("/api/resident/login-code", json={"phone": phone}).json()["dev_code"]


def test_bound_resident_can_log_in_on_another_device(c, ledger, monkeypatch):
    phone = ledger["owner"]
    monkeypatch.setattr(config, "RESIDENT_LOGIN_DEMO_PHONES", frozenset())
    assert c.post("/api/resident/login-code", json={"phone": phone}).status_code == 503
    monkeypatch.setattr(config, "RESIDENT_LOGIN_DEMO_PHONES", {phone})
    bind_code = code_for(c, phone)
    assert c.post("/api/resident/login", json={"phone": phone, "code": bind_code}).status_code == 400
    unbound_code = login_code(c, phone)
    r = c.post("/api/resident/login", json={"phone": phone, "code": unbound_code})
    assert r.status_code == 403 and r.json()["code"] == "not_bound"
    me = bind(c, ledger, code=bind_code).json()["resident"]
    assert c.post("/api/resident/login", json={"phone": phone, "code": unbound_code}).status_code == 400
    with SessionLocal() as db:
        row = db.scalars(select(PhoneCode).where(PhoneCode.phone == phone, PhoneCode.purpose == "resident_login")).one()
        row.created_at -= timedelta(minutes=2)
        db.commit()
    code = login_code(c, phone)
    r = c.post("/api/resident/login", json={"phone": phone, "code": code})
    assert r.status_code == 200 and r.json()["resident"] == me
    assert c.get("/api/resident/me", headers=auth_for(r.json())).json() == me
    assert c.post("/api/resident/login", json={"phone": phone, "code": code}).status_code == 400


def test_family_sharing_requires_target_confirmation_and_revokes_old_links(c, ledger):
    owner = bind(c, ledger).json()
    owner_auth = auth_for(owner)
    with SessionLocal() as db:
        db.add(
            Elder(
                resident_id=owner["resident"]["id"],
                house_id=owner["resident"]["house"]["id"],
                name=owner["resident"]["name"],
                age=70,
                last_checkin_at=utcnow(),
            )
        )
        db.commit()

    endpoint = "/api/resident/family/invitations"
    assert c.post(endpoint, headers=owner_auth, json={"phone": ledger["owner"]}).status_code == 400
    request = {"phone": ledger["family"], "share_checkin": True}
    r = c.post(endpoint, headers=owner_auth, json=request)
    assert r.status_code == 200 and r.json()["state"] == "pending"
    invitation_id = r.json()["id"]
    assert ledger["family"] not in r.text
    assert c.post(endpoint, headers=owner_auth, json=request).json()["id"] == invitation_id
    path = f"{endpoint}/{invitation_id}"
    assert c.get(path).status_code == 401
    assert c.post(f"{path}/accept", headers=owner_auth).status_code == 404

    family = bind(c, ledger, name="孙绑定", phone=ledger["family"]).json()
    family_auth = auth_for(family)
    assert c.get(path, headers=family_auth).json()["state"] == "pending"
    assert c.get(f"{path}/checkin", headers=family_auth).status_code == 404
    assert c.post(f"{path}/accept", headers=family_auth).json()["state"] == "active"
    assert c.post(f"{path}/accept", headers=family_auth).status_code == 404
    r = c.get(f"{path}/checkin", headers=family_auth)
    assert r.status_code == 200 and r.json()["last_checkin_at"]
    assert set(r.json()) == {"name", "last_checkin_at"}
    assert r.headers["Cache-Control"] == "private, no-store"
    assert c.get("/api/resident/family", headers=family_auth).json()["items"][0]["state"] == "active"
    assert c.delete(path, headers=owner_auth).status_code == 204
    assert c.get(f"{path}/checkin", headers=family_auth).status_code == 404
    assert c.post(f"{path}/accept", headers=family_auth).status_code == 404
    assert c.get("/api/resident/family", headers=family_auth).json()["items"] == []
    assert c.post(endpoint, headers=owner_auth, json=request).json()["id"] != invitation_id


def test_family_rejects_an_expired_or_incompatible_invitation(c, ledger):
    owner = bind(c, ledger).json()
    owner_auth = auth_for(owner)
    phone = next(PHONES)
    house_id = ledger["houses"][("1", "0101")]
    with SessionLocal() as db:
        db.add(Resident(house_id=house_id, name="同房租户", phone=phone, relation="租户"))
        db.commit()
    tenant_auth = auth_for(bind(c, ledger, name="同房租户", phone=phone).json())
    endpoint = "/api/resident/family/invitations"
    tenant = c.post(endpoint, json={"phone": phone}, headers=owner_auth).json()
    assert c.post(f"{endpoint}/{tenant['id']}/accept", headers=tenant_auth).status_code == 404

    family = c.post(endpoint, json={"phone": ledger["family"]}, headers=owner_auth).json()
    family_auth = auth_for(bind(c, ledger, name="孙绑定", phone=ledger["family"]).json())
    with SessionLocal() as db:
        db.get(FamilyInvitation, family["id"]).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    assert c.post(f"{endpoint}/{family['id']}/accept", headers=family_auth).status_code == 404
    new = c.post(endpoint, json={"phone": ledger["family"]}, headers=owner_auth).json()
    assert new["id"] != family["id"]
    assert c.post(f"{endpoint}/{new['id']}/accept", headers=family_auth).status_code == 200
    with SessionLocal() as db:
        db.get(Resident, owner["resident"]["id"]).activated = False
        db.commit()
    assert c.get(f"{endpoint}/{new['id']}", headers=family_auth).status_code == 404
    assert c.get("/api/resident/family", headers=family_auth).json()["items"] == []


def test_family_home_reads_only_current_grants_and_uses_beijing_day(c, ledger, monkeypatch):
    # 北京时间刚过午夜，UTC 日期仍是前一天。
    now = datetime(2026, 12, 1, 16, 5, tzinfo=UTC).replace(tzinfo=None)
    monkeypatch.setattr(resident_family, "utcnow", lambda: now)
    monkeypatch.setattr(eldercare, "utcnow", lambda: now)
    owner = bind(c, ledger).json()
    owner_auth = auth_for(owner)
    family_auth = auth_for(bind(c, ledger, name="孙绑定", phone=ledger["family"]).json())
    home = "/api/resident/family/checkins"
    invitations = "/api/resident/family/invitations"
    with SessionLocal() as db:
        elder = Elder(
            resident_id=owner["resident"]["id"],
            house_id=owner["resident"]["house"]["id"],
            name=owner["resident"]["name"],
            age=70,
            consent_at=now - timedelta(days=1),
        )
        db.add(elder)
        db.commit()
        elder_id = elder.id

    def invite(share: bool) -> str:
        r = c.post(invitations, headers=owner_auth, json={"phone": ledger["family"], "share_checkin": share})
        assert r.status_code == 200
        return r.json()["id"]

    assert c.get(home).status_code == 401
    no_share = invite(False)
    assert c.post(f"{invitations}/{no_share}/accept", headers=family_auth).status_code == 200
    assert c.get(home, headers=family_auth).json() == {"items": []}
    assert c.delete(f"{invitations}/{no_share}", headers=owner_auth).status_code == 204

    shared = invite(True)
    assert c.get(home, headers=family_auth).json() == {"items": []}
    assert c.post(f"{invitations}/{shared}/accept", headers=family_auth).status_code == 200
    assert c.get(home, headers=owner_auth).json() == {"items": []}
    r = c.get(home, headers=family_auth)
    assert r.headers["Cache-Control"] == "private, no-store"
    expected = {
        "id": shared,
        "name": owner["resident"]["name"],
        "reported_today": False,
        "reminder_status": "unavailable",
    }
    assert r.json()["items"] == [{**expected, "last_checkin_at": None, "last_checkin_day": None}]

    with SessionLocal() as db:
        db.get(Elder, elder_id).last_checkin = date(2026, 12, 1)
        db.commit()
    assert c.get(home, headers=family_auth).json()["items"] == [
        {**expected, "last_checkin_at": None, "last_checkin_day": "2026-12-01"}
    ]
    assert c.post("/api/eldercare/checkin", headers=owner_auth).status_code == 200
    assert c.get(home, headers=family_auth).json()["items"] == [
        {
            **expected,
            "reported_today": True,
            "last_checkin_at": "2026-12-01T16:05:00Z",
            "last_checkin_day": "2026-12-02",
        }
    ]

    assert c.delete(f"{invitations}/{shared}", headers=owner_auth).status_code == 204
    assert c.get(home, headers=family_auth).json() == {"items": []}
    assert c.get(f"{invitations}/{shared}/checkin", headers=family_auth).status_code == 404


@pytest.mark.parametrize("external_channel", ["", "sms", "voice"])
def test_family_checkin_reminder_requires_opt_in_and_delivers_once_per_beijing_day(
    c, ledger, monkeypatch, external_channel
):
    # 北京 23:58，跨到下一天时 UTC 仍为当天。
    now = datetime(2026, 12, 1, 15, 58, tzinfo=UTC).replace(tzinfo=None)
    monkeypatch.setattr(resident_family, "utcnow", lambda: now)
    monkeypatch.setattr(eldercare, "utcnow", lambda: now)
    owner = bind(c, ledger).json()
    owner_auth = auth_for(owner)
    family_auth = auth_for(bind(c, ledger, name="孙绑定", phone=ledger["family"]).json())
    calls = []

    def provider_post(params, http, endpoint):
        calls.append((params, endpoint))
        return httpx.Response(
            200,
            json={"Code": "OK", "CallId": "checkin-test-call"}
            if external_channel == "voice"
            else {"Code": "OK", "BizId": "checkin-test-sms"},
        )

    monkeypatch.setattr(config, "FAMILY_CHECKIN_REMINDER_CHANNEL", external_channel)
    monkeypatch.setattr(config, "SMS_PROVIDER", "aliyun")
    monkeypatch.setattr(config, "ALIYUN_ACCESS_KEY_ID", "example_id")
    monkeypatch.setattr(config, "ALIYUN_ACCESS_KEY_SECRET", "example_secret")
    monkeypatch.setattr(config, "SMS_SIGN_NAME", "演示社区")
    monkeypatch.setattr(config, "SMS_TEMPLATES", "checkin=SMS_CHECKIN")
    monkeypatch.setattr(config, "SMS_TEST_WHITELIST", ledger["owner"])
    monkeypatch.setattr(config, "VOICE_CALLED_SHOW", "01000000000")
    monkeypatch.setattr(config, "CHECKIN_VOICE_START_CODE", "TTS_CHECKIN")
    monkeypatch.setattr(notify_providers, "_post", provider_post)
    home = "/api/resident/family/checkins"
    invites = "/api/resident/family/invitations"
    with SessionLocal() as db:
        elder = Elder(
            resident_id=owner["resident"]["id"],
            house_id=owner["resident"]["house"]["id"],
            name=owner["resident"]["name"],
            age=70,
            consent_at=now - timedelta(days=1),
        )
        db.add(elder)
        db.commit()
        elder_id = elder.id

    def new_invite() -> str:
        r = c.post(invites, headers=owner_auth, json={"phone": ledger["family"], "share_checkin": True})
        assert r.status_code == 200 and r.json()["allow_checkin_reminder"] is False
        return f"{invites}/{r.json()['id']}"

    def inbox(auth):
        return [item for item in c.get("/api/notify/inbox", headers=auth).json()["items"] if item["biz"] == "checkin"]

    path = new_invite()
    permission = f"{path}/reminder-permission"
    send = f"{path}/reminder"
    assert c.post(send, headers=family_auth).status_code == 404
    assert c.patch(permission, headers=owner_auth, json={"allowed": True}).status_code == 404
    assert c.post(f"{path}/accept", headers=family_auth).status_code == 200
    assert c.post(send, headers=family_auth).status_code == 404
    assert c.patch(permission, headers=family_auth, json={"allowed": True}).status_code == 404
    assert c.patch(permission, headers=owner_auth, json={"allowed": True}).json() == {"allow_checkin_reminder": True}
    assert c.post(send, headers=owner_auth).status_code == 404
    assert c.get(home, headers=family_auth).json()["items"][0]["reminder_status"] == "available"

    second_phone = next(PHONES)
    with SessionLocal() as db:
        second_family = Resident(
            house_id=ledger["houses"][("1", "0101")],
            name="另一位家属",
            phone=second_phone,
            relation="家属",
            activated=True,
        )
        db.add(second_family)
        db.commit()
        second_auth = {"Authorization": f"Bearer {create_resident_token(second_family.id, second_family.house_id)}"}
    second_id = c.post(invites, headers=owner_auth, json={"phone": second_phone, "share_checkin": True}).json()["id"]
    second_path = f"{invites}/{second_id}"
    assert c.post(f"{second_path}/accept", headers=second_auth).status_code == 200
    assert c.patch(f"{second_path}/reminder-permission", headers=owner_auth, json={"allowed": True}).status_code == 200

    with SessionLocal() as db:
        elder = db.get(Elder, elder_id)
        elder.away_from = elder.away_to = date(2026, 12, 1)
        db.commit()
    assert c.get(home, headers=family_auth).json()["items"][0]["reminder_status"] == "unavailable"
    assert c.post(send, headers=family_auth).status_code == 404
    assert inbox(owner_auth) == []
    with SessionLocal() as db:
        elder = db.get(Elder, elder_id)
        elder.away_from = elder.away_to = None
        db.commit()

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(c.post, send, headers=family_auth) for _ in range(2)]
        responses = [future.result() for future in futures]
    assert all(r.status_code == 200 for r in responses)
    assert {r.json()["status"] for r in responses} == {"sent", "already_sent"}
    assert c.get(home, headers=family_auth).json()["items"][0]["reminder_status"] == "sent"
    assert c.get(home, headers=second_auth).json()["items"][0]["reminder_status"] == "unavailable"
    assert c.post(f"{second_path}/reminder", headers=second_auth).status_code == 429
    assert inbox(family_auth) == []
    messages = inbox(owner_auth)
    assert len(messages) == 1
    assert messages[0]["title"] == "家人提醒您报平安"
    assert messages[0]["link"] == "/s/elder/#checkin"
    assert len(calls) == bool(external_channel)
    if external_channel:
        params, endpoint = calls[0]
        with SessionLocal() as db:
            delivery = db.scalar(
                select(NotifyMessage).where(
                    NotifyMessage.biz == "checkin",
                    NotifyMessage.channel == external_channel,
                    NotifyMessage.target_id == owner["resident"]["id"],
                )
            )
            assert delivery.result == "sent" and delivery.phone == ledger["owner"]
            assert delivery.provider_msg_id
        if external_channel == "sms":
            assert params["Action"] == "SendSms" and params["TemplateCode"] == "SMS_CHECKIN"
        else:
            assert endpoint == config.ALIYUN_VOICE_ENDPOINT and params["Action"] == "IvrCall"
            assert params["MenuKeyMap.1.Key"] == eldercare_rules.VOICE_CHECKIN_KEY
            assert params["StartCode"] == "TTS_CHECKIN"

    assert c.patch(permission, headers=owner_auth, json={"allowed": False}).status_code == 200
    assert c.post(send, headers=family_auth).status_code == 404
    assert c.delete(path, headers=owner_auth).status_code == 204
    assert c.post(send, headers=family_auth).status_code == 404

    path = new_invite()
    assert c.post(f"{path}/accept", headers=family_auth).status_code == 200
    assert c.patch(f"{path}/reminder-permission", headers=owner_auth, json={"allowed": True}).status_code == 200
    assert c.post(f"{path}/reminder", headers=family_auth).json()["status"] == "already_sent"
    assert len(inbox(owner_auth)) == 1

    now += timedelta(minutes=3)
    assert c.get(home, headers=family_auth).json()["items"][0]["reminder_status"] == "unavailable"
    assert c.post(f"{path}/reminder", headers=family_auth).status_code == 429
    now += eldercare_rules.MANUAL_FAMILY_REMINDER_COOLDOWN - timedelta(minutes=3)
    assert c.get(home, headers=family_auth).json()["items"][0]["reminder_status"] == "available"
    assert c.post(f"{path}/reminder", headers=family_auth).json() == {"status": "sent"}
    assert c.post("/api/eldercare/checkin", headers=owner_auth).status_code == 200
    item = c.get(home, headers=family_auth).json()["items"][0]
    assert item["reported_today"] and item["reminder_status"] == "unavailable"
    assert c.post(f"{path}/reminder", headers=family_auth).json() == {"status": "already_reported"}
    assert len(inbox(owner_auth)) == 2
    assert len(calls) == 2 * bool(external_channel)


def test_new_account_requires_manager(c, ledger, monkeypatch):
    phone = next(PHONES)
    monkeypatch.setattr(config, "RESIDENT_LOGIN_DEMO_PHONES", {phone})
    house = ledger["houses"][("1", "0201")]
    body = dict(phone=phone, name="新住户", house_id=house, request_review=True, code=code_for(c, phone))
    assert c.post("/api/resident/bind", json=body).json() == {"pending": True}
    assert c.post("/api/resident/login", json=dict(phone=phone, code=login_code(c, phone))).status_code == 403
    with SessionLocal() as db:
        assert not db.scalar(select(Resident).where(Resident.phone == phone))
    approve(c, phone, house)
    with SessionLocal() as db:
        person = db.scalar(select(Resident).where(Resident.phone == phone))
        assert person.activated and person.house_id == house and person.relation == "家属"


@pytest.fixture
def parcel_house(ledger):
    from app.models.parcels import Parcel

    yield
    with SessionLocal() as db:
        for row in db.scalars(select(Parcel).where(Parcel.house_id == ledger["houses"][("1", "0101")])):
            db.delete(row)
        db.commit()


@pytest.mark.usefixtures("parcel_house")
def test_station_proxy_and_exception(c, ledger):
    from app.models.parcels import Parcel

    owner = auth_for(bind(c, ledger).json())
    other = auth_for(bind(c, ledger, name="孙绑定", phone=ledger["family"]).json())
    staff = manager()
    data = dict(
        tracking_no="YT" + ledger["owner"],
        carrier="圆通",
        phone_tail=ledger["owner"][-4:],
        house_id=ledger["houses"][("1", "0101")],
        pickup_code="A1-9001",
    )
    res = c.post("/api/parcels", json=data, headers=staff)
    assert res.status_code == 200, res.text
    key = res.json()["id"]
    with SessionLocal() as db:
        db.get(Parcel, key).in_at -= timedelta(hours=73)
        db.commit()
    assert c.get("/api/parcels/mine", headers=owner).json()["items"][0]["aged"]
    assert not c.get("/api/parcels/mine", headers=other).json()["items"]
    url = f"/api/parcels/{key}"
    proxy = dict(name="张三", tail="8866")
    assert c.post(url + "/proxy", headers=other, json=proxy).status_code == 404
    assert c.post(url + "/proxy", headers=owner, json=proxy).status_code == 200
    assert any(x["id"] == key and x["proxy_tail"] == "8866" for x in c.get("/api/parcels/board", headers=staff).json())

    def act(action, tail="8866"):
        return c.post(
            url + "/handle", headers=staff, json=dict(action=action, code="A1-9001", tail=tail, note="联系收件人")
        )

    assert act("follow").status_code == 200
    assert act("exception").json()["status"] == "exception"
    assert act("pick").status_code == 409
    assert act("resolve").status_code == 200
    assert act("pick", "9999").status_code == 409
    assert act("pick").json()["status"] == "picked"
    assert act("pick").status_code == 409
    assert c.get("/api/parcels/mine", headers=owner).json()["items"][0]["status"] == "picked"


def test_rejected_application_can_resubmit(c, ledger):
    phone = next(PHONES)
    house = ledger["houses"][("1", "0201")]
    data = dict(name="申请人", phone=phone, code=code_for(c, phone), house_id=house, request_review=True)
    assert c.post("/api/resident/bind", json=data).json() == {"pending": True}
    headers = manager()
    apps = c.get("/api/property/houses", headers=headers).json()
    key = next(a["id"] for a in apps if a["phone"] == phone)
    url = f"/api/property/houses/{key}"
    assert c.post(url, headers=headers, json={"ok": False}).status_code == 400
    assert c.post(url, headers=headers, json={"ok": False, "note": "请核对门牌"}).status_code == 200
    assert c.post(url, headers=headers, json={"ok": True}).status_code == 409
    with SessionLocal() as db:
        assert not db.scalar(select(Resident).where(Resident.phone == phone))
        row = db.scalar(select(PhoneCode).where(PhoneCode.phone == phone))
        row.created_at -= timedelta(minutes=2)
        db.commit()
    data.update(code=code_for(c, phone), house_id=ledger["houses"][("1", "1001")])
    assert c.post("/api/resident/bind", json=data).json() == {"pending": True}
    approve(c, phone, data["house_id"])
    with SessionLocal() as db:
        assert db.scalar(select(Resident).where(Resident.phone == phone)).house_id == data["house_id"]


@pytest.mark.usefixtures("parcel_house")
def test_withdraw_proxy_and_return(c, ledger):
    owner = auth_for(bind(c, ledger).json())
    staff = manager()
    body = dict(
        tracking_no="SF" + ledger["owner"],
        carrier="顺丰",
        phone_tail=ledger["owner"][-4:],
        house_id=ledger["houses"][("1", "0101")],
        pickup_code="A2-9010",
    )
    key = c.post("/api/parcels", json=body, headers=staff).json()["id"]
    base = f"/api/parcels/{key}"
    assert c.post(base + "/proxy", headers=owner, json=dict(name="邻居", tail="4433")).status_code == 200
    assert c.post(base + "/proxy", headers=owner, json={}).json()["proxy_name"] is None
    assert (
        c.post(base + "/handle", headers=staff, json=dict(action="pick", code="A2-9010", tail="4433")).status_code
        == 409
    )
    assert (
        c.post(base + "/handle", headers=staff, json=dict(action="return", note="按收件人要求退回")).status_code == 200
    )
    assert c.get("/api/parcels/mine", headers=owner).json()["items"][0]["status"] == "returned"
    assert c.post(base + "/proxy", headers=owner, json=dict(name="邻居", tail="4433")).status_code == 409
