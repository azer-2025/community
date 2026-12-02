from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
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
from app.models.alerts import Alert
from app.models.chronic import ChronicReading
from app.models.elders import Elder
from app.models.family_care import CareVisit
from app.models.houses import Building, House, Resident
from app.models.medication import MISSED, TAKEN, Medication, MedicationConsent, MedicationDose, MedicationPlan
from app.models.notify import NotifyMessage
from app.models.phone_code import PhoneCode
from app.models.security_home import SecurityDevice, SecurityEvent
from app.models.staff import OperationLog, Staff
from app.routers import resident_family
from app.rules import family_care as rules
from app.rules.medication import CONSENT_VERSION
from app.security import create_resident_token, create_token
from app.services import eldercare, family_care, family_care_brief, notify_providers
from app.services.operator import OperatorClient, get_operator
from app.timeutil import cn_day_start, utcnow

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


def test_split_care_scopes_only_share_authorized_summary(pilot, monkeypatch):
    client, factory, headers, ids = pilot
    today = date(2026, 12, 2)
    now = cn_day_start(today) + timedelta(hours=12)
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    sent_choices = []

    def model_text(url, model, choices):
        sent_choices.append(choices)
        return None

    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_URL", "http://127.0.0.1/v1/chat/completions")
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL", "test-model")
    monkeypatch.setattr(family_care_brief, "_model_text", model_text)
    patient, child = ids["elder"], ids["child"]
    assert set_pilot(client, headers, 1).status_code == 200
    assert set_pilot(client, headers, 2).status_code == 200
    assert allow(client, headers, child, medication_rate=True).status_code == 404
    assert allow(client, headers, ids["tenant"], security=True).status_code == 404
    with factory.begin() as db:
        recipient = db.get(Resident, child).phone
        medication = Medication(resident_id=patient, name="服药隐私标记", created_by=patient, start_date=today)
        db.add(medication)
        db.add(MedicationConsent(resident_id=patient, version=CONSENT_VERSION))
        db.flush()
        for hour, state in ((8, TAKEN), (10, MISSED)):
            plan = MedicationPlan(medication_id=medication.id, at=f"{hour:02}:00")
            db.add(plan)
            db.flush()
            db.add(
                MedicationDose(
                    medication_id=medication.id,
                    plan_id=plan.id,
                    resident_id=patient,
                    due_at=cn_day_start(today) + timedelta(hours=hour),
                    status=state,
                )
            )
        med_id = medication.id
        for age, kind, level in (
            (1, "bp", "notice"),
            (6, "glucose", "warn"),
            (7, "bp", "urgent"),
            (0, "hr", "urgent"),
            (-1, "bp", "urgent"),
        ):
            db.add(
                ChronicReading(
                    resident_id=patient,
                    kind=kind,
                    level=level,
                    value=123.456,
                    measured_at=now - timedelta(days=age),
                    note="测量隐私标记",
                )
            )
        device = SecurityDevice(no="pilot-owner-door", kind="door", house_id=1, household="owner")
        other = SecurityDevice(no="pilot-tenant-smoke", kind="smoke", house_id=1, household="tenant")
        db.add_all([device, other])
        db.flush()
        db.add_all(
            [
                SecurityEvent(
                    device_id=device.id,
                    house_id=1,
                    household="owner",
                    kind="door_open",
                    level="warn",
                    at=now - timedelta(minutes=3),
                    detail="住宅隐私标记",
                ),
                SecurityEvent(device_id=other.id, house_id=1, household="tenant", kind="smoke", level="danger", at=now),
                SecurityEvent(
                    device_id=device.id,
                    house_id=1,
                    household="owner",
                    kind="door_open",
                    level="danger",
                    at=now,
                    status="false_alarm",
                ),
            ]
        )

    link = invite(client, headers, recipient, share=False)
    assert client.post(f"{link}/accept", headers=headers["child"]).status_code == 200

    def load():
        response = client.get(f"{CARE}/home?focus=1", headers=headers["child"])
        assert response.status_code == 200 and "no-store" in response.headers["Cache-Control"]
        return response.json()

    flags = allow(client, headers, child).json()
    assert all(flags[field] is False for field in rules.GRANT_FIELDS)
    assert allow(client, headers, child, checkin=True, view_checkin=False).status_code == 400
    assert allow(client, headers, child, medication_name=True).status_code == 400
    assert load()["guarded"] == []
    assert allow(client, headers, child, medication_rate=True).status_code == 200
    data = load()
    assert data["guarded"][0]["medication_rate"] and not data["guarded"][0]["medication_name"]
    assert data["medication"] == {"total": 2, "completed": 1, "items": [], "updated_at": now.isoformat() + "Z"}
    assert data["checkin"] is data["chronic_summary"] is data["security_summary"] is None
    assert "服药隐私标记" not in str(data)
    assert "服药隐私标记" not in client.get("/api/notify/inbox", headers=headers["child"]).text
    assert client.get(f"/api/medication/meds/{med_id}", headers=headers["child"]).status_code == 404
    assert client.get(f"/api/chronic/readings?resident_id={patient}", headers=headers["child"]).status_code == 404

    flags = allow(
        client, headers, child, checkin=True, visit_apply=True, medication_name=True, chronic=True, security=True
    ).json()
    assert flags["view_checkin"] is flags["request_visit"] is True
    data = load()
    assert data["medication"]["items"][0] == {"slot": "08:00", "name": "服药隐私标记", "done": True}
    assert sent_choices and "服药隐私标记" not in str(sent_choices)
    assert "服药隐私标记" not in data["summary_brief"]["text"]
    assert data["chronic_summary"]["level"] == "attention"
    assert data["chronic_summary"]["count"] == 2
    assert data["security_summary"]["detail"] == "门被打开"
    assert data["security_summary"]["level"] == "warning"
    assert all(secret not in str(data) for secret in ("测量隐私标记", "住宅隐私标记", "123.456", "烟雾报警"))

    assert allow(client, headers, child, medication_name=False).status_code == 200
    assert "服药隐私标记" not in str(load())
    assert allow(client, headers, child, medication_name=True).status_code == 200
    result = allow(client, headers, child, medication_rate=False, chronic=False, security=False).json()
    assert result["medication_name"] is False and result["checkin"] is True
    data = load()
    assert data["medication"] is data["chronic_summary"] is data["security_summary"] is None
    assert (
        allow(
            client, headers, child, medication_rate=True, medication_name=True, chronic=True, security=True
        ).status_code
        == 200
    )
    assert client.delete(link, headers=headers["elder"]).status_code == 204
    assert load()["guarded"] == []
    link = invite(client, headers, recipient, share=False)
    assert client.post(f"{link}/accept", headers=headers["child"]).status_code == 200
    assert allow(client, headers, child, view_checkin=True).status_code == 200
    data = load()
    assert data["checkin"] and data["medication"] is data["chronic_summary"] is data["security_summary"] is None
    access = client.get(f"{CARE}/access", headers=headers["elder"]).json()["items"]
    assert {"medication_name_off", "family_medication", "family_chronic", "family_security"} <= {
        row["kind"] for row in access
    }
    assert "服药隐私标记" not in str(access)


def test_brief_tracks_current_grant_checkin_and_beijing_midnight(pilot, monkeypatch):
    client, factory, headers, ids = pilot
    now = cn_day_start(date(2026, 12, 2)) + timedelta(hours=23, minutes=59)
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    monkeypatch.setattr(eldercare, "utcnow", lambda: now)
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_URL", "http://127.0.0.1/v1/chat/completions")
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL", "test-model")
    calls = []

    def respond(url, model, choices):
        calls.append(choices)
        return choices[0][0] + "。"

    monkeypatch.setattr(family_care_brief, "_model_text", respond)
    assert set_pilot(client, headers, 1).status_code == 200
    assert set_pilot(client, headers, 2).status_code == 200
    with factory() as db:
        recipient = db.get(Resident, ids["child"]).phone
    link = invite(client, headers, recipient, share=False)
    assert client.post(f"{link}/accept", headers=headers["child"]).status_code == 200

    def read(who):
        result = client.get(f"{CARE}/home?focus=1", headers=headers[who])
        assert result.status_code == 200 and "no-store" in result.headers["Cache-Control"]
        return result.json()["summary_brief"]

    assert allow(client, headers, ids["child"], visit_apply=True).status_code == 200
    assert read("child") is None and not calls
    for who in ("child", "same"):
        assert allow(client, headers, ids[who], checkin=True).status_code == 200
    first = read("child")
    assert first["local_compute"] and first["text"] == rules.BRIEF_CHECKIN_PHRASES["empty"][0] + "。"
    assert read("child") == first and len(calls) == 1
    assert read("same")["text"] == first["text"] and len(calls) == 2

    assert client.post(f"{CARE}/checkin", headers=headers["elder"]).status_code == 200
    assert "已报平安" in read("child")["text"] and len(calls) == 3
    now += timedelta(microseconds=500)
    assert client.post(f"{CARE}/checkin", headers=headers["elder"]).status_code == 200
    assert "已报平安" in read("child")["text"] and len(calls) == 4
    now += timedelta(minutes=1)
    assert "还没报平安" in read("child")["text"] and len(calls) == 5
    assert allow(client, headers, ids["child"], checkin=False).status_code == 200
    assert read("child") is None and len(calls) == 5
    assert read("same")["local_compute"] and len(calls) == 6
    assert client.delete(link, headers=headers["elder"]).status_code == 204
    assert read("child") is None and len(calls) == 6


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


def test_real_duty_visit_exposes_only_operational_fields(pilot):
    client, factory, headers, ids = pilot
    patient = ids["elder"]
    health_note, drug_name, chronic_note = "病历专用标记", "用药专用标记", "慢病专用标记"
    with factory.begin() as db:
        elder = db.get(Elder, 1)
        elder.health_consent = True
        elder.health_note = health_note
        db.add(Alert(elder_id=elder.id, kind="sos"))
        db.add(Medication(resident_id=patient, name=drug_name, created_by=patient, start_date=date(2026, 12, 2)))
        db.add(
            ChronicReading(
                resident_id=patient, kind="bp", value=120, value2=80, measured_at=utcnow(), note=chronic_note
            )
        )

    assert set_pilot(client, headers, 1).status_code == 200
    assert allow(client, headers, ids["same"], request_visit=True).status_code == 200
    summary = submit(client, headers, who="same").json()["visit"]
    assert set(summary) == {
        "id",
        "no",
        "state",
        "label",
        "outcome",
        "outcome_code",
        "created_at",
        "accepted_at",
        "arrived_at",
        "replied_at",
        "ack_seconds",
        "arrive_seconds",
        "complete_seconds",
        "backfilled",
        "waiting",
        "fallback_phone",
    }
    duty_path = f"{CARE}/duty/visits/{summary['id']}"
    detail = client.get(duty_path, headers=headers["duty"])
    assert detail.status_code == 200 and "no-store" in detail.headers["Cache-Control"]
    body = detail.json()
    assert set(body) - set(summary) == {
        "house",
        "elder",
        "callback",
        "explanations",
        "explanation_timeline",
        "handoff",
        "backfilled_stages",
    }
    assert body["house"] == "试点楼1单元101" and body["elder"] == "试点老人"
    assert body["callback"] == "10000000002" and body["explanations"] == ["电话未接"]
    assert not any(marker in detail.text for marker in (health_note, drug_name, chronic_note))
    queue = client.get(f"{CARE}/duty", headers=headers["duty"])
    assert queue.json() == [summary]
    assert client.get(duty_path, headers=headers["other_duty"]).status_code == 404
    assert client.patch(duty_path, headers=headers["other_duty"], json={"state": "assigned"}).status_code == 404
    assert client.get(duty_path, headers=headers["same"]).status_code == 401

    with factory() as db:
        ticket_id = db.get(CareVisit, summary["id"]).ticket_id
        alert_id = db.scalar(select(Alert.id).where(Alert.elder_id == 1))
    assert client.get(f"/api/tickets/{ticket_id}", headers=headers["duty"]).status_code == 404
    elder_detail = client.get("/api/elders/1", headers=headers["duty"]).json()
    assert elder_detail["health_note"] == "" and elder_detail["alerts"][0]["elder"]["health_note"] == ""
    alerts = client.get("/api/alerts", headers=headers["duty"]).json()
    assert alerts[0]["elder"]["health_note"] == ""
    dash = client.get("/api/dashboard", headers=headers["duty"]).json()
    assert dash["alerts"][0]["elder"]["health_note"] == ""
    handled = client.post(f"/api/alerts/{alert_id}/handle", headers=headers["duty"], json={"outcome": "误触"})
    assert handled.status_code == 200 and handled.json()["elder"]["health_note"] == ""
    assert client.get("/api/elders/1", headers=headers["admin"]).json()["health_note"] == health_note
    assert client.get("/api/medication/people", headers=headers["duty"]).status_code == 401
    assert client.get("/api/chronic/people", headers=headers["duty"]).status_code == 401

    assert allow(client, headers, ids["same"], request_visit=False).status_code == 200
    assert client.get(duty_path, headers=headers["duty"]).json()["callback"] == ""
    assert client.get(f"{CARE}/visits/{summary['id']}", headers=headers["same"]).status_code == 404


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
