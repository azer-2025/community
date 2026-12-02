from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from json import loads
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app import config
from app.db import Base, get_db
from app.main import app
from app.models.elders import Elder
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.models.phone_code import PhoneCode
from app.models.staff import OperationLog, Staff
from app.routers import resident_family
from app.rules import family_care as rules
from app.security import create_resident_token, create_token
from app.services import notify_providers
from app.services.operator import OperatorClient, get_operator
from app.timeutil import utcnow

CARE = "/api/family-care"
FAMILY = "/api/resident/family"
AUTH = "/api/resident/auth"
PHONE = "027-00000000"
HOURS = "工作日 09:00–18:00"


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def pilot(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DEV_MODE", False)
    engine = create_engine(f"sqlite:///{tmp_path / 'pilot.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, autoflush=False, expire_on_commit=False)
    with factory.begin() as db:
        db.add_all([Building(id=1, name="试点楼"), Building(id=2, name="跨户楼"), Building(id=3, name="其他楼")])
        db.add_all([House(id=i, building_id=i, unit="1", room="101") for i in range(1, 4)])
        residents = {
            "elder": (1, "业主"),
            "same": (1, "家属"),
            "tenant": (1, "租户"),
            "child": (2, "业主"),
            "stranger": (2, "业主"),
            "outside": (3, "业主"),
        }
        ids = {name: i for i, name in enumerate(residents, start=1)}
        for name, (house_id, relation) in residents.items():
            db.add(
                Resident(
                    id=ids[name],
                    name=name,
                    phone=f"1000000{ids[name]:04d}",
                    house_id=house_id,
                    relation=relation,
                    activated=True,
                )
            )
        db.add(Elder(id=1, name="试点老人", resident_id=ids["elder"], house_id=1, age=76, consent_at=utcnow()))
        db.add_all(
            [
                Staff(id=1, username="admin-pilot", name="管理员", role="admin", password_hash=""),
                Staff(id=2, username="duty-pilot", name="值班员", role="duty", password_hash=""),
                Staff(id=3, username="other-duty", name="外楼值班员", role="duty", password_hash=""),
            ]
        )
        headers = {name: bearer(create_resident_token(ids[name], row[0])) for name, row in residents.items()}
        headers.update(
            admin=bearer(create_token(1, 0)), duty=bearer(create_token(2, 0)), other_duty=bearer(create_token(3, 0))
        )

    def use_db():
        with factory() as db:
            yield db

    app.dependency_overrides[get_db] = use_db
    client = TestClient(app)
    try:
        yield client, factory, headers, ids
    finally:
        client.close()
        del app.dependency_overrides[get_db]
        engine.dispose()


def set_pilot(client, headers, ident, enabled=True, *, full=True):
    settings = {"service_hours": HOURS, "duty_phone": PHONE, "duty_staff_id": 2} if full else {}
    return client.patch(
        f"{CARE}/pilot", headers=headers["admin"], json={"building_id": ident, "enabled": enabled, **settings}
    )


def invite(client, headers, recipient, *, share=True):
    response = client.post(
        f"{FAMILY}/invite", headers=headers["elder"], json={"phone": recipient, "share_checkin": share}
    )
    assert response.status_code == 200, response.text
    return f"{FAMILY}/invitations/{response.json()['id']}"


def allow(client, headers, family_id, **fields):
    return client.patch(f"{CARE}/grants/{family_id}", headers=headers["elder"], json=fields)


def submit(client, headers, who="child", key=None):
    return client.post(
        f"{CARE}/elders/1/visits",
        headers=headers[who],
        json={"request_key": key or str(uuid4()), "explanation": "电话未接"},
    )


def test_pilot_permissions_get_current_ledger_and_admin_audit(pilot):
    client, factory, headers, ids = pilot
    home = f"{CARE}/home"
    closed = client.get(home, headers=headers["elder"])
    assert closed.status_code == 403
    assert closed.json() == {
        "code": rules.PILOT_NOT_OPEN,
        "message": rules.PILOT_CLOSED_MESSAGE,
        "detail": {
            "pilot_enabled": False,
            "service_hours": rules.PILOT_SERVICE_HOURS,
            "duty_phone": "",
        },
    }
    assert (
        client.patch(f"{CARE}/pilot", headers=headers["duty"], json={"enabled": True, "building_id": 1}).status_code
        == 403
    )
    assert set_pilot(client, headers, 1, full=False).status_code == 400
    assert set_pilot(client, headers, 1).status_code == 200
    assert set_pilot(client, headers, 2).status_code == 200
    assert set_pilot(client, headers, 1).status_code == 200
    assert client.get(home, headers=headers["outside"]).status_code == 403
    assert allow(client, headers, ids["same"], view_checkin=True).status_code == 200
    assert allow(client, headers, ids["tenant"], view_checkin=True).status_code == 404
    assert allow(client, headers, ids["child"], view_checkin=True).status_code == 404
    path = invite(client, headers, "10000000004")
    assert client.post(f"{path}/accept", headers=headers["stranger"]).status_code == 404
    assert client.post(f"{path}/accept", headers=headers["child"]).status_code == 200
    assert allow(client, headers, ids["child"], view_checkin=True).status_code == 200
    for who in ("same", "child"):
        data = client.get(f"{home}?focus=1", headers=headers[who]).json()
        assert data["pilot_enabled"] and data["duty_phone"] == PHONE and data["service_hours"] == HOURS
        assert data["checkin"]["state"] == "empty"
    for who in ("tenant", "stranger"):
        data = client.get(f"{home}?focus=1", headers=headers[who]).json()
        assert data["checkin"] is None and data["guarded"] == []
    with factory.begin() as db:
        db.delete(db.get(Resident, ids["child"]))
    assert client.get(home, headers=headers["child"]).status_code == 401
    assert client.get(f"{AUTH}/me", headers=headers["child"]).status_code == 401
    assert client.post(f"{AUTH}/renew", headers=headers["child"]).status_code == 401
    assert client.get(FAMILY, headers=headers["elder"]).json()["items"] == []

    with factory() as db:
        logs = db.scalars(select(OperationLog).order_by(OperationLog.id)).all()
        assert len(logs) == 2
        for ident, log in enumerate(logs, start=1):
            detail = loads(log.detail)
            assert log.action == rules.PILOT_OPERATION and log.staff_id == 1 and log.at
            assert log.target == f"楼栋 {ident}"
            assert not detail["before"]["pilot_enabled"] and detail["after"]["pilot_enabled"]


@pytest.mark.parametrize("at_state", [0, 1, 2])
def test_shutdown_preserves_in_flight_staff_path_and_blocks_new_requests(pilot, at_state):
    client, _, headers, ids = pilot
    response = client.patch(
        f"{CARE}/pilot",
        headers=headers["admin"],
        json={
            "community": config.OPERATOR_COMMUNITY,
            "enabled": True,
            "duty_staff_id": 2,
            "service_hours": HOURS,
            "duty_phone": PHONE,
        },
    )
    assert len(response.json()["items"]) == 3
    assert allow(client, headers, ids["same"], request_visit=True).status_code == 200
    key = str(uuid4())
    visit_id = submit(client, headers, who="same", key=key).json()["visit"]["id"]
    duty_path = f"{CARE}/duty/visits/{visit_id}"
    states = [{"state": "assigned"}, {"state": "processing"}, {"state": "done", "outcome": "safe"}]
    for state in states[:at_state]:
        assert client.patch(duty_path, headers=headers["duty"], json=state).status_code == 200
    assert set_pilot(client, headers, 1, False, full=False).status_code == 200
    denied = submit(client, headers, who="same")
    assert denied.status_code == 403 and denied.json()["detail"]["duty_phone"] == PHONE
    assert PHONE in denied.json()["message"]
    assert allow(client, headers, ids["same"], view_checkin=True).status_code == 403
    assert (
        client.post(
            f"{FAMILY}/invite", headers=headers["elder"], json={"phone": "10000000004", "share_checkin": True}
        ).status_code
        == 403
    )
    assert client.get(f"{CARE}/visits/{visit_id}", headers=headers["same"]).status_code == 200
    assert client.get(duty_path, headers=headers["other_duty"]).status_code == 404
    for state in states[at_state:]:
        assert client.patch(duty_path, headers=headers["duty"], json=state).status_code == 200
    assert client.get(duty_path, headers=headers["duty"]).json()["state"] == "done"
    assert set_pilot(client, headers, 1, full=False).status_code == 200
    assert client.get(f"{CARE}/home", headers=headers["elder"]).json()["pilot_enabled"]


def test_cross_house_revocation_blocks_reads_and_receipts_even_after_reinvite(pilot):
    client, factory, headers, ids = pilot
    for ident in (1, 2):
        assert set_pilot(client, headers, ident).status_code == 200
    path = invite(client, headers, "10000000004")
    assert client.post(f"{path}/accept", headers=headers["child"]).status_code == 200
    assert (
        client.patch(f"{path}/reminder-permission", headers=headers["elder"], json={"allowed": True}).status_code == 200
    )
    assert allow(client, headers, ids["child"], view_checkin=True, request_visit=True).status_code == 200
    visit_id = submit(client, headers).json()["visit"]["id"]
    assert client.delete(path, headers=headers["elder"]).status_code == 204
    assert client.get(f"{path}/checkin", headers=headers["child"]).status_code == 404
    assert client.post(f"{path}/reminder", headers=headers["child"]).status_code == 404
    assert client.get(f"{CARE}/home?focus=1", headers=headers["child"]).json()["guarded"] == []
    new_path = invite(client, headers, "10000000004")
    assert new_path != path
    assert client.post(f"{new_path}/accept", headers=headers["child"]).status_code == 200
    assert allow(client, headers, ids["child"], view_checkin=True, request_visit=True).status_code == 200
    assert client.get(f"{CARE}/visits/{visit_id}", headers=headers["child"]).status_code == 404
    for state in ({"state": "assigned"}, {"state": "processing"}, {"state": "done", "outcome": "safe"}):
        assert client.patch(f"{CARE}/duty/visits/{visit_id}", headers=headers["duty"], json=state).status_code == 200
    with factory() as db:
        assert not db.scalars(select(NotifyMessage.id).where(NotifyMessage.target == "resident")).all()


def test_invitation_quota_replacement_expiry_and_single_accept(pilot, monkeypatch):
    client, _, headers, _ = pilot
    assert set_pilot(client, headers, 1).status_code == 200
    now = utcnow()
    monkeypatch.setattr(resident_family, "utcnow", lambda: now)
    original = invite(client, headers, "10000000004")
    assert invite(client, headers, "10000000004") == original
    replacement = invite(client, headers, "10000000004", share=False)
    errors = client.post(f"{original}/accept", headers=headers["child"])
    assert errors.status_code == 404
    with ThreadPoolExecutor(max_workers=2) as pool:
        admitted = list(
            pool.map(lambda _: client.post(f"{replacement}/accept", headers=headers["child"]).status_code, range(2))
        )
    assert sorted(admitted) == [200, 404]
    pending = invite(client, headers, "10000000005")
    for i in range(rules.INVITATION_DAILY_MAX - 3):
        invite(client, headers, f"10000001{i:03d}")
    limited = client.post(f"{FAMILY}/invite", headers=headers["elder"], json={"phone": "10000000061"})
    assert limited.status_code == 429
    now += timedelta(hours=rules.INVITATION_HOURS)
    expired = client.post(f"{pending}/accept", headers=headers["stranger"])
    assert expired.status_code == 404 and expired.json() == errors.json()
    assert invite(client, headers, "10000000005") != pending


def test_multiple_elder_registrations_require_address_reconciliation(pilot):
    client, factory, headers, _ = pilot
    assert set_pilot(client, headers, 1).status_code == 200
    with factory.begin() as db:
        other = Resident(id=9, house_id=2, name="elder", phone="10000000001", activated=True)
        db.add(other)
        db.add(Elder(id=2, name="同一老人", resident_id=9, house_id=2, age=76, consent_at=utcnow()))
    conflict = client.get(f"{CARE}/home", headers=headers["elder"])
    assert conflict.status_code == 409 and conflict.json()["message"] == rules.RESIDENCE_CONFLICT


def test_production_sms_login_binding_renewal_and_operator_error(pilot, monkeypatch):
    client, factory, headers, ids = pilot
    delivered = {}

    def send(phone, template, params):
        assert template == "test-template"
        delivered[phone] = params["code"]
        return notify_providers.Outcome(ok=True)

    monkeypatch.setattr(config, "RESIDENT_CODE_SMS_TEMPLATE", "test-template")
    monkeypatch.setattr(notify_providers, "enabled", lambda: True)
    monkeypatch.setattr(notify_providers, "send_sms", send)
    phone = "10000000001"
    response = client.post(f"{AUTH}/login-code", json={"phone": phone})
    assert response.status_code == 200 and set(response.json()) == {"cooldown_seconds", "expires_in_seconds"}
    code = delivered[phone]
    assert client.post(f"{AUTH}/login-code", json={"phone": phone}).status_code == 429
    logged = client.post(f"{AUTH}/login", json={"phone": phone, "code": code})
    assert logged.status_code == 200
    assert client.post(f"{AUTH}/login", json={"phone": phone, "code": code}).status_code == 400
    renewed = client.post(f"{AUTH}/renew", headers=bearer(logged.json()["token"]))
    assert renewed.status_code == 200
    assert client.get(f"{AUTH}/me", headers=bearer(renewed.json()["token"])).json() == renewed.json()["resident"]
    with factory() as db:
        assert db.scalar(select(PhoneCode.digest)) != code
        assert db.scalars(select(NotifyMessage.id)).all() == []

    unbound = "10000000006"
    with factory.begin() as db:
        db.get(Resident, ids["outside"]).activated = False
    assert client.post(f"{AUTH}/login-code", json={"phone": unbound}).status_code == 200
    not_bound = client.post(f"{AUTH}/login", json={"phone": unbound, "code": delivered[unbound]})
    assert not_bound.status_code == 403 and not_bound.json()["code"] == "not_bound"
    assert client.post(f"{AUTH}/phone-code", json={"phone": unbound}).status_code == 200
    bound = client.post(
        "/api/resident/bind", json={"phone": unbound, "code": delivered[unbound], "name": "outside", "house_id": 3}
    )
    assert bound.status_code == 200

    def unreachable(request):
        raise httpx.ConnectError("内部地址", request=request)

    app.dependency_overrides[get_operator] = lambda: OperatorClient(httpx.MockTransport(unreachable))
    try:
        menu = client.get("/api/resident/menu", headers=headers["elder"])
    finally:
        del app.dependency_overrides[get_operator]
    assert menu.status_code == 502
    assert menu.json() == {
        "code": "upstream_error",
        "message": "服务菜单暂时无法加载，请稍后再试",
        "detail": "服务菜单暂时无法加载，请稍后再试",
    }
