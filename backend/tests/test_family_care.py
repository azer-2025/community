from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from random import Random
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

from app import config
from app.db import Base, get_db
from app.main import app
from app.models.elders import Elder
from app.models.family_care import CarePilot, CareSubmission, CareVisit
from app.models.houses import Resident
from app.models.notify import NotifyMessage
from app.models.staff import Staff
from app.models.tickets import Ticket
from app.rules import family_care as rules
from app.rules.family_care import DEMO_STAFF, DEMO_TICKET_SOURCE
from app.security import create_resident_token, create_token
from app.seed.family_care import seed
from app.services import eldercare, family_care
from app.timeutil import cn_date, iso, utcnow

BASE = "/api/family-care"
OWNER = 890001
SECOND_OWNER = 890002
FAMILY = 890003
SECOND_FAMILY = 890004
TENANT = 890005
STRANGER = 890006
EXPLANATION = "演练中打了两次电话都没人接"


def auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def care(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "FAMILY_CARE_DEMO", True)
    monkeypatch.setenv("FAMILY_CARE_DEMO_PASSWORD", "pytest-care-only-784")
    db_engine = create_engine(f"sqlite:///{tmp_path / 'family.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(db_engine)
    db_factory = sessionmaker(db_engine, autoflush=False, expire_on_commit=False)
    with db_factory() as db:
        seed(db, Random(0), utcnow())
        seed(db, Random(0), utcnow())
        owner = db.get(Elder, OWNER)
        owner.health_note = "REAL_HEALTH_DETAIL"
        duty = db.scalar(select(Staff).where(Staff.username == DEMO_STAFF))
        outside = Staff(username="outside", name="无关楼栋值班员", role="duty", password_hash="")
        manager = Staff(username="outside-admin", name="测试管理员", role="admin", password_hash="")
        db.add_all([outside, manager])
        db.commit()
        headers = {
            rid: auth(create_resident_token(rid, db.get(Resident, rid).house_id)) for rid in range(OWNER, STRANGER + 1)
        }
        headers.update(
            duty=auth(create_token(duty.id, duty.token_version)),
            outside=auth(create_token(outside.id, outside.token_version)),
            admin=auth(create_token(manager.id, manager.token_version)),
        )

    def use_db():
        with db_factory() as db:
            yield db

    app.dependency_overrides[get_db] = use_db
    client = TestClient(app)
    try:
        yield client, db_factory, headers
    finally:
        client.close()
        del app.dependency_overrides[get_db]
        db_engine.dispose()


def get(client, headers, path, who):
    return client.get(f"{BASE}{path}", headers=headers[who])


def grant(client, headers, scope, who=FAMILY, changed_by=OWNER):
    return client.patch(f"{BASE}/grants/{who}", headers=headers[changed_by], json=scope)


def submit(client, headers, who=FAMILY, key=None, elder=OWNER, explanation=EXPLANATION):
    return client.post(
        f"{BASE}/elders/{elder}/visits",
        headers=headers[who],
        json={"request_key": str(key or uuid4()), "explanation": explanation},
    )


def advance(client, headers, visit_id, state, **detail):
    return client.patch(f"{BASE}/duty/visits/{visit_id}", headers=headers["duty"], json={"state": state, **detail})


def test_status_states_independent_grants_and_audit(care, monkeypatch):
    client, db_factory, headers = care
    mine = get(client, headers, "/home", OWNER).json()
    assert mine["me"]["checkin"]["state"] == "empty"
    assert {item["id"] for item in mine["me"]["contacts"]} == {FAMILY, SECOND_FAMILY}
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["guarded"] == []
    assert grant(client, headers, {"view_checkin": True}, who=TENANT).status_code == 404
    assert grant(client, headers, {"view_checkin": True}, changed_by=STRANGER).status_code == 404

    assert grant(client, headers, {"view_checkin": True}).status_code == 200
    parent = get(client, headers, f"/home?focus={OWNER}", FAMILY)
    assert "no-store" in parent.headers["Cache-Control"]
    assert parent.json()["checkin"]["state"] == "empty"
    assert submit(client, headers).status_code == 404

    with db_factory() as db:
        elder = db.get(Elder, OWNER)
        elder.last_checkin = cn_date(utcnow()) - timedelta(days=1)
        db.commit()
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["checkin"]["state"] == "pending"
    with db_factory() as db:
        db.get(Elder, OWNER).last_checkin_at = utcnow() + timedelta(days=1)
        db.commit()
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["checkin"]["state"] == "stale"

    now = utcnow()
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    monkeypatch.setattr(eldercare, "utcnow", lambda: now)
    first = client.post(f"{BASE}/checkin", headers=headers[OWNER]).json()
    now += timedelta(seconds=1)
    repeated = client.post(f"{BASE}/checkin", headers=headers[OWNER]).json()
    assert first["state"] == "reported"
    assert repeated["confirmed_at"] == iso(now)
    assert first["confirmed_at"] != repeated["confirmed_at"]
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["checkin"]["source"] == "在家庭守护演练中"

    assert grant(client, headers, {"view_checkin": False, "request_visit": True}).status_code == 200
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["checkin"] is None
    assert get(client, headers, f"/home?focus={OWNER}", TENANT).json()["guarded"] == []
    assert submit(client, headers).status_code == 200
    ledger = get(client, headers, "/access", OWNER).json()["items"]
    assert {"checkin_on", "checkin_off", "family_checkin", "visit_on"} <= {item["kind"] for item in ledger}
    assert get(client, headers, "/access", FAMILY).status_code == 404
    assert get(client, headers, "/access", SECOND_OWNER).json()["items"] == []


@pytest.mark.parametrize(
    ("outcome", "label", "extra"),
    [
        ("safe", "已确认平安", {}),
        ("no_answer", "无人应答／暂未核实", {}),
        ("referred", "发现异常，已转应急", {"handoff": "演练交接给应急人员"}),
    ],
)
def test_staff_lifecycle_restricts_fields_and_deduplicates_notifications(care, outcome, label, extra):
    client, db_factory, headers = care
    assert grant(client, headers, {"request_visit": True}).status_code == 200
    key = uuid4()
    data = submit(client, headers, key=key).json()
    visit_id = data["visit"]["id"]

    assert data["merged"] is False
    assert data["visit"]["outcome_code"] is None
    assert get(client, headers, "/duty", "outside").status_code == 404
    assert get(client, headers, f"/duty/visits/{visit_id}", "admin").status_code == 404
    assert client.get("/api/dashboard", headers=headers["duty"]).status_code == 403
    duty_row = get(client, headers, f"/duty/visits/{visit_id}", "duty").json()
    assert duty_row["explanations"] == [EXPLANATION]
    assert "家庭守护演练楼" in duty_row["house"]
    assert "REAL_HEALTH_DETAIL" not in str(duty_row)
    assert EXPLANATION not in str(get(client, headers, f"/visits/{visit_id}", FAMILY).json())
    assert get(client, headers, f"/visits/{visit_id}", STRANGER).status_code == 404

    with db_factory() as db:
        ticket = db.get(CareVisit, visit_id).ticket
        ticket_id = ticket.id
        assert ticket.source == DEMO_TICKET_SOURCE
        assert not ticket.description and ticket.resident_id is None
    assert client.get("/api/tickets", headers=headers["admin"]).json() == []
    assert client.get(f"/api/tickets/{ticket_id}", headers=headers["admin"]).status_code == 404

    with db_factory() as db:
        row = db.get(CareVisit, visit_id)
        row.ticket.created_at -= timedelta(minutes=12)
        row.routed_at = row.ticket.created_at
        db.commit()
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).json()["waiting"] is True
    assert advance(client, headers, visit_id, "processing").status_code == 409
    assert advance(client, headers, visit_id, "done", outcome=outcome, **extra).status_code == 409
    assert advance(client, headers, visit_id, "assigned", outcome="safe").status_code == 400
    early = iso(utcnow() - timedelta(days=1))
    assert advance(client, headers, visit_id, "assigned", reported_at=early).status_code == 400
    backfilled = iso(utcnow() - timedelta(minutes=1))
    assert advance(client, headers, visit_id, "assigned", reported_at=backfilled).json()["accepted_at"] == backfilled
    assert advance(client, headers, visit_id, "done", outcome=outcome, **extra).status_code == 409
    assert advance(client, headers, visit_id, "processing").json()["arrived_at"]
    assert advance(client, headers, visit_id, "assigned").status_code == 409
    assert advance(client, headers, visit_id, "done").status_code == 400
    assert advance(client, headers, visit_id, "done", outcome="safe", handoff="交接说明").status_code == 400
    if outcome == "referred":
        assert advance(client, headers, visit_id, "done", outcome=outcome).status_code == 400
    finished = advance(client, headers, visit_id, "done", outcome=outcome, **extra).json()
    assert finished["outcome"] == label and finished["replied_at"]
    assert finished["outcome_code"] == outcome
    assert advance(client, headers, visit_id, "done", outcome=outcome, **extra).json() == finished
    alternative = "no_answer" if outcome == "safe" else "safe"
    assert advance(client, headers, visit_id, "done", outcome=alternative).status_code == 409
    if outcome == "referred":
        assert advance(client, headers, visit_id, "done", outcome=outcome, handoff="改写交接").status_code == 409
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).json() == finished
    assert submit(client, headers, key=key).json()["visit"] == finished

    with db_factory() as db:
        messages = db.scalars(select(NotifyMessage)).all()
        assert len(messages) == 4
        assert {row.channel for row in messages} == {"app"}
        assert {row.target for row in messages} == {"staff", "resident"}
        assert all(EXPLANATION not in row.body and label not in row.body for row in messages)
    records = get(client, headers, "/access", OWNER).json()["items"]
    assert {r["kind"] for r in records} >= {"duty_read", "duty_assigned", "duty_processing", "duty_done"}
    assert all(EXPLANATION not in str(record) for record in records)


def test_visit_timing_distinguishes_live_backfilled_and_legacy_stages(care, monkeypatch):
    client, db_factory, headers = care
    started = datetime(2026, 12, 2, 15, 59, 50, 800000, tzinfo=UTC).replace(tzinfo=None)
    now = started
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    assert grant(client, headers, {"request_visit": True}).status_code == 200
    visit = submit(client, headers).json()["visit"]
    visit_id = visit["id"]
    path = f"/visits/{visit_id}"
    duty_path = f"/duty{path}"
    assert [visit[k] for k in ("ack_seconds", "arrive_seconds", "complete_seconds")] == [None, None, None]
    assert visit["backfilled"] is False

    now = started + timedelta(seconds=30)
    with db_factory.begin() as db:
        db.get(CareVisit, visit_id).routed_at = started + timedelta(seconds=10)
    assert advance(client, headers, visit_id, "assigned", reported_at="2026-12-02T23:59:59+08:00").status_code == 400
    accepted = advance(client, headers, visit_id, "assigned", reported_at="2026-12-03T00:00:02.300+08:00")
    assert accepted.status_code == 200
    assert accepted.json()["accepted_at"] == "2026-12-02T16:00:02Z"
    assert accepted.json()["ack_seconds"] == 11
    assert accepted.json()["backfilled"] is True
    assert advance(client, headers, visit_id, "assigned").json() == accepted.json()

    now = started + timedelta(seconds=40)
    assert advance(client, headers, visit_id, "processing", reported_at="2026-12-03T00:00:02+08:00").status_code == 400
    assert advance(client, headers, visit_id, "processing", reported_at="2026-12-03T00:01:00+08:00").status_code == 400
    assert advance(client, headers, visit_id, "processing", reported_at="2026-12-03T00:00:29").status_code == 422
    arrived = advance(client, headers, visit_id, "processing").json()
    assert arrived["arrive_seconds"] == 28 and arrived["complete_seconds"] is None

    now = started + timedelta(seconds=70)
    finished = advance(
        client, headers, visit_id, "done", outcome="safe", reported_at="2026-12-03T00:00:45.100+08:00"
    ).json()
    assert finished["complete_seconds"] == 14 and finished["backfilled"] is True
    assert get(client, headers, path, FAMILY).json() == finished
    assert get(client, headers, path, STRANGER).status_code == 404
    assert get(client, headers, duty_path, "outside").status_code == 404
    assert get(client, headers, duty_path, "duty").json()["backfilled_stages"] == {
        "assigned": True,
        "processing": False,
        "done": True,
    }

    with db_factory.begin() as db:
        legacy = db.get(CareVisit, visit_id)
        legacy.accepted_backfilled = legacy.arrived_backfilled = legacy.replied_backfilled = None
    legacy_detail = get(client, headers, duty_path, "duty").json()
    assert legacy_detail["backfilled_stages"] == {"assigned": None, "processing": None, "done": None}
    assert legacy_detail["backfilled"] is False and legacy_detail["complete_seconds"] == 14


def test_concurrent_submit_merges_revoke_stops_access_and_notice(care):
    client, db_factory, headers = care
    for who in (FAMILY, SECOND_FAMILY):
        assert grant(client, headers, {"request_visit": True, "view_checkin": True}, who=who).status_code == 200
    key = uuid4()
    notes = {FAMILY: "电话没接，麻烦核实", SECOND_FAMILY: "按门铃也没有回应"}
    gate = Barrier(4)

    def concurrent_request(who):
        gate.wait(timeout=10)
        return submit(client, headers, who=who, key=key, explanation=notes[who])

    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(concurrent_request, (FAMILY, SECOND_FAMILY, FAMILY, SECOND_FAMILY)))
    assert all(response.status_code == 200 for response in responses)
    results = [response.json() for response in responses]
    visit = results[0]["visit"]
    assert all(result["visit"] == visit for result in results)
    assert sorted(result["merged"] for result in results) == [False, True, True, True]
    visit_id = visit["id"]
    assert submit(client, headers, key=key, explanation="断网后修改了文字").json() == {"visit": visit, "merged": True}

    duty = get(client, headers, f"/duty/visits/{visit_id}", "duty").json()
    timeline = duty["explanation_timeline"]
    assert timeline["next"] is None
    assert {item["text"] for item in timeline["items"]} == set(notes.values())
    assert all(item["at"] and item["at"].endswith("Z") for item in timeline["items"])
    assert get(client, headers, f"/duty/visits/{visit_id}", "outside").status_code == 404
    for who in notes:
        assert get(client, headers, f"/visits/{visit_id}", who).json() == visit
    with db_factory() as db:
        assert db.scalar(select(func.count()).select_from(Ticket)) == 1
        assert db.scalar(select(func.count()).select_from(CareSubmission)) == 2
        notice = db.scalars(select(NotifyMessage)).one()
        assert notice.target == "staff" and not notice.body
        events = db.get(CareVisit, visit_id).ticket.events
        assert [event.action for event in events] == ["建单", rules.VISIT_SUPPLEMENT_EVENT]
        assert not events[-1].note

    assert grant(client, headers, {"request_visit": False}).status_code == 200
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).status_code == 404
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["checkin"] is not None
    assert grant(client, headers, {"view_checkin": False}).status_code == 200
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).json()["guarded"] == []
    assert grant(client, headers, {"request_visit": True}).status_code == 200
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).status_code == 404
    assert submit(client, headers, key=key).status_code == 409

    assert advance(client, headers, visit_id, "assigned").status_code == 200
    assert advance(client, headers, visit_id, "processing").status_code == 200
    assert advance(client, headers, visit_id, "done", outcome="safe").status_code == 200
    with db_factory() as db:
        notified_ids = db.scalars(select(NotifyMessage.target_id).where(NotifyMessage.target == "resident")).all()
        assert notified_ids == [SECOND_FAMILY] * 3
    assert submit(client, headers, who=SECOND_FAMILY).json()["visit"]["id"] != visit_id
    replay = submit(client, headers, who=SECOND_FAMILY, key=key).json()
    assert replay["merged"] and replay["visit"]["id"] == visit_id and replay["visit"]["state"] == "done"


def test_duty_note_timeline_keeps_legacy_notes_and_paginates(care, monkeypatch):
    client, db_factory, headers = care
    monkeypatch.setattr(rules, "PAGE_SIZE", 2)
    assert grant(client, headers, {"request_visit": True}).status_code == 200
    response = submit(client, headers)
    assert response.status_code == 200, response.text
    visit = response.json()["visit"]
    with db_factory() as db:
        db.scalars(select(CareSubmission)).one().submitted_at = None
        db.commit()
    for text in ("追加说明甲", "追加说明乙"):
        assert submit(client, headers, explanation=text).json()["visit"]["id"] == visit["id"]

    path = f"/duty/visits/{visit['id']}"
    latest = get(client, headers, path, "duty").json()["explanation_timeline"]
    assert [item["text"] for item in latest["items"]] == ["追加说明甲", "追加说明乙"]
    earlier = get(client, headers, f"{path}?before_note={latest['next']}", "duty").json()["explanation_timeline"]
    assert earlier["next"] is None
    assert len(earlier["items"]) == 1
    assert earlier["items"][0]["text"] == EXPLANATION and earlier["items"][0]["at"] is None


def test_changed_binding_and_unavailable_duty(care):
    client, db_factory, headers = care
    assert grant(client, headers, {"request_visit": True, "view_checkin": True}).status_code == 200
    with db_factory() as db:
        db.scalar(select(Staff).where(Staff.username == DEMO_STAFF)).active = False
        db.commit()
    assert submit(client, headers).status_code == 409
    with db_factory() as db:
        db.get(Resident, FAMILY).house_id = 890004
        db.commit()
    assert get(client, headers, f"/home?focus={OWNER}", FAMILY).status_code == 401
    fresh = auth(create_resident_token(FAMILY, 890004))
    assert client.get(f"{BASE}/home?focus={OWNER}", headers=fresh).json()["guarded"] == []


def test_demo_disabled_and_ordinary_account_excluded(care, monkeypatch):
    client, db_factory, headers = care
    with db_factory() as db:
        resident = Resident(name="普通住户", house_id=890001, phone="regular", activated=True)
        db.add(resident)
        db.commit()
        ordinary = auth(create_resident_token(resident.id, resident.house_id))
    assert client.get(f"{BASE}/home", headers=ordinary).status_code == 404
    monkeypatch.setattr(config, "FAMILY_CARE_DEMO", False)
    assert get(client, headers, "/home", OWNER).status_code == 404
    assert get(client, headers, "/duty", "duty").status_code == 403


def test_notification_failure_rolls_back_and_retry_is_safe(care, monkeypatch):
    from fastapi import HTTPException

    from app.services import family_care

    client, db_factory, headers = care
    assert grant(client, headers, {"request_visit": True}).status_code == 200
    key = uuid4()

    def unavailable(*_args, **_kwargs):
        raise HTTPException(503, "演练站内通知暂不可用")

    with monkeypatch.context() as patch:
        patch.setattr(family_care.notify, "send", unavailable)
        assert submit(client, headers, key=key).status_code == 503
    with db_factory() as db:
        for model in (Ticket, CareVisit, CareSubmission, NotifyMessage):
            assert db.scalar(select(func.count()).select_from(model)) == 0

    visit_id = submit(client, headers, key=key).json()["visit"]["id"]
    with monkeypatch.context() as patch:
        patch.setattr(family_care.notify, "send", unavailable)
        assert advance(client, headers, visit_id, "assigned").status_code == 503
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).json()["state"] == "pending"
    assert advance(client, headers, visit_id, "assigned").status_code == 200
    assert advance(client, headers, visit_id, "assigned").status_code == 200
    with db_factory() as db:
        assert db.scalar(select(func.count()).select_from(NotifyMessage)) == 2


def test_access_pagination_does_not_cross_members(care):
    from app.models.family_care import CareAccess

    client, db_factory, headers = care
    with db_factory() as db:
        db.add_all(
            [
                CareAccess(elder_id=OWNER, actor_id=FAMILY, actor_name="演练家属", kind="family_checkin")
                for _ in range(23)
            ]
            + [CareAccess(elder_id=SECOND_OWNER, actor_id=FAMILY, actor_name="其他家庭家属", kind="family_checkin")]
        )
        db.commit()
    page = get(client, headers, "/access", OWNER).json()
    rest = get(client, headers, f"/access?before={page['next']}", OWNER).json()
    assert len(page["items"]) == 20 and len(rest["items"]) == 3 and rest["next"] is None
    assert {row["actor"] for row in page["items"] + rest["items"]} == {"演练家属"}


def prepare_roster_building(care, monkeypatch):
    _, db_factory, _ = care
    monkeypatch.setattr(family_care, "DEMO_BUILDINGS", ())
    monkeypatch.setattr(rules, "DEMO_BUILDING_ID", -1)
    monkeypatch.setattr(rules, "DEMO_ELDER_IDS", frozenset())
    monkeypatch.setattr(rules, "DEMO_RESIDENT_IDS", frozenset())

    def linked_family(db, elder, family):
        if elder and elder.id == OWNER and family and family.id == SECOND_OWNER:
            return (
                elder.house_id,
                family_care.household.group_of(elder.resident),
                family.house_id,
                family_care.household.group_of(family),
                0,
                None,
            )
        return None

    monkeypatch.setattr(family_care, "_binding", linked_family)
    with db_factory() as db:
        elder = db.get(Elder, OWNER)
        elder.consent_at = utcnow()
        building_id = elder.house.building_id
        room = Staff(username="roster-room", name="总值班室", role="duty", password_hash="")
        primary = Staff(username="roster-primary", name="当班员", role="duty", password_hash="")
        substitute = Staff(username="roster-substitute", name="替班员", role="duty", password_hash="")
        db.add_all([room, primary, substitute])
        db.flush()
        db.add_all(
            [
                CarePilot(
                    building_id=ident,
                    enabled=True,
                    service_hours="全天",
                    duty_phone="+8613800000000",
                    duty_staff_id=room.id,
                    accept_timeout_minutes=5,
                )
                for ident in {building_id}
            ]
        )
        db.commit()
        return building_id, room.id, primary.id, substitute.id


def test_duty_roster_admin_validation_timezone_and_audit(care, monkeypatch):
    client, db_factory, headers = care
    building_id, _, primary_id, substitute_id = prepare_roster_building(care, monkeypatch)
    now = datetime(2026, 12, 2, 1, 0, tzinfo=UTC)
    monkeypatch.setattr(family_care, "utcnow", lambda: now.replace(tzinfo=None))
    path = f"{BASE}/pilot/{building_id}/roster"
    shift = {
        "starts_at": "2026-12-02T08:00:00+08:00",
        "ends_at": "2026-12-02T12:00:00+08:00",
        "primary_staff_id": primary_id,
        "substitute_staff_id": substitute_id,
        "accept_timeout_minutes": 5,
    }
    assert client.get(path, headers=headers[SECOND_OWNER]).status_code == 401
    assert client.put(path, headers=headers["admin"], json={"shifts": [shift]}).status_code == 200
    assert client.get(path, headers=headers["admin"]).json()["items"][0]["starts_at"] == "2026-12-02T00:00:00Z"

    overlap = {**shift, "starts_at": "2026-12-02T11:00:00+08:00", "ends_at": "2026-12-02T13:00:00+08:00"}
    conflict = client.put(path, headers=headers["admin"], json={"shifts": [shift, overlap]})
    assert conflict.status_code == 409
    with db_factory() as db:
        admin_id = db.scalar(select(Staff.id).where(Staff.username == "outside-admin"))
    invalid_role = {**shift, "primary_staff_id": admin_id}
    assert client.put(path, headers=headers["admin"], json={"shifts": [invalid_role]}).status_code == 400
    assert client.get(path, headers=headers["admin"]).json()["items"][0]["primary_staff_id"] == primary_id
    with db_factory() as db:
        logs = db.scalars(select(Staff).where(Staff.username == "roster-primary")).all()
        assert len(logs) == 1
        from app.models.staff import OperationLog

        assert db.scalar(select(OperationLog).where(OperationLog.action == "family_care_roster")) is not None


def test_duty_roster_routes_to_primary_substitute_room_and_exposes_fallback(care, monkeypatch):
    from app.services.family_care import escalate_pending_visits

    client, db_factory, headers = care
    building_id, room_id, primary_id, substitute_id = prepare_roster_building(care, monkeypatch)
    now = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)
    monkeypatch.setattr(family_care, "utcnow", lambda: now.replace(tzinfo=None))
    assert grant(client, headers, {"request_visit": True}, who=SECOND_OWNER).status_code == 200
    roster = client.put(
        f"{BASE}/pilot/{building_id}/roster",
        headers=headers["admin"],
        json={
            "shifts": [
                {
                    "starts_at": "2026-12-02T08:00:00+08:00",
                    "ends_at": "2026-12-02T12:00:00+08:00",
                    "primary_staff_id": primary_id,
                    "substitute_staff_id": substitute_id,
                    "accept_timeout_minutes": 5,
                }
            ]
        },
    )
    assert roster.status_code == 200
    response = submit(client, headers, who=SECOND_OWNER)
    assert response.status_code == 200, response.text
    visit = response.json()["visit"]
    visit_id = visit["id"]
    with db_factory() as db:
        care_visit = db.get(CareVisit, visit_id)
        shift_id = care_visit.shift_id
        assert care_visit.staff_id == primary_id and care_visit.assignment_stage == "primary"

    monkeypatch.setattr(family_care, "utcnow", lambda: (now + timedelta(minutes=5)).replace(tzinfo=None))
    with db_factory() as db:
        assert escalate_pending_visits(db, now.replace(tzinfo=None) + timedelta(minutes=5)) == 1
        db.commit()
        care_visit = db.get(CareVisit, visit_id)
        assert care_visit.staff_id == substitute_id and care_visit.assignment_stage == "substitute"
        assert care_visit.shift_id == shift_id

    with db_factory() as db:
        assert escalate_pending_visits(db, now.replace(tzinfo=None) + timedelta(minutes=5)) == 0
        db.commit()
    monkeypatch.setattr(family_care, "utcnow", lambda: (now + timedelta(minutes=10)).replace(tzinfo=None))
    with db_factory() as db:
        assert escalate_pending_visits(db, now.replace(tzinfo=None) + timedelta(minutes=10)) == 1
        db.commit()
        care_visit = db.get(CareVisit, visit_id)
        assert care_visit.staff_id == room_id and care_visit.assignment_stage == "room"
        events = [event.action for event in care_visit.ticket.events]
        assert rules.VISIT_ESCALATION_EVENT in events and rules.VISIT_ROOM_EVENT in events
    assert get(client, headers, f"/visits/{visit_id}", SECOND_OWNER).json()["fallback_phone"] == "+8613800000000"


def test_no_active_roster_uses_room_and_records_one_phone_fallback(care, monkeypatch):
    from app.services.family_care import escalate_pending_visits

    client, db_factory, headers = care
    _, room_id, _, _ = prepare_roster_building(care, monkeypatch)
    now = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)
    monkeypatch.setattr(family_care, "utcnow", lambda: now.replace(tzinfo=None))
    assert grant(client, headers, {"request_visit": True}, who=SECOND_OWNER).status_code == 200
    with db_factory.begin() as db:
        db.get(Staff, room_id).active = False
    response = submit(client, headers, who=SECOND_OWNER)
    assert response.status_code == 409
    assert response.json()["detail"]["fallback_phone"] == "+8613800000000"
    with db_factory.begin() as db:
        db.get(Staff, room_id).active = True
    response = submit(client, headers, who=SECOND_OWNER)
    assert response.status_code == 200, response.text
    visit = response.json()["visit"]
    visit_id = visit["id"]
    assert visit["fallback_phone"] == "+8613800000000"
    with db_factory() as db:
        row = db.get(CareVisit, visit_id)
        assert row.staff_id == room_id and row.assignment_stage == "room" and row.shift_id is None

    deadline = now.replace(tzinfo=None) + timedelta(minutes=5)
    with db_factory() as db:
        assert escalate_pending_visits(db, deadline) == 1
        db.commit()
        row = db.get(CareVisit, visit_id)
        assert row.fallback_prompted_at == deadline
        assert [event.action for event in row.ticket.events].count(rules.VISIT_PHONE_FALLBACK_EVENT) == 1
    with db_factory() as db:
        assert escalate_pending_visits(db, deadline + timedelta(minutes=1)) == 0
        db.commit()
        row = db.get(CareVisit, visit_id)
        assert [event.action for event in row.ticket.events].count(rules.VISIT_PHONE_FALLBACK_EVENT) == 1


def test_clearing_active_roster_hands_off_open_visits_to_room(care, monkeypatch):
    from app.services.family_care import escalate_pending_visits

    client, db_factory, headers = care
    building_id, room_id, primary_id, substitute_id = prepare_roster_building(care, monkeypatch)
    now = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)
    monkeypatch.setattr(family_care, "utcnow", lambda: now.replace(tzinfo=None))
    assert grant(client, headers, {"request_visit": True}, who=SECOND_OWNER).status_code == 200
    path = f"{BASE}/pilot/{building_id}/roster"
    shift = {
        "starts_at": "2026-12-02T08:00:00+08:00",
        "ends_at": "2026-12-02T09:00:00+08:00",
        "primary_staff_id": primary_id,
        "substitute_staff_id": substitute_id,
        "accept_timeout_minutes": 5,
    }
    assert client.put(path, headers=headers["admin"], json={"shifts": [shift]}).status_code == 200
    response = submit(client, headers, who=SECOND_OWNER)
    assert response.status_code == 200, response.text
    visit_id = response.json()["visit"]["id"]
    with db_factory() as db:
        assert db.get(CareVisit, visit_id).staff_id == primary_id

    assert client.put(path, headers=headers["admin"], json={"shifts": []}).status_code == 200
    routed_at = now.replace(tzinfo=None) + timedelta(minutes=1)
    with db_factory.begin() as db:
        db.get(Staff, room_id).active = False
    with db_factory.begin() as db:
        assert escalate_pending_visits(db, routed_at) == 1
        visit = db.get(CareVisit, visit_id)
        assert visit.staff_id == primary_id and visit.assignment_stage == "primary"
        assert visit.fallback_prompted_at == routed_at
        assert rules.VISIT_ROOM_EVENT not in [event.action for event in visit.ticket.events]
    with db_factory.begin() as db:
        db.get(Staff, room_id).active = True
    routed_at += timedelta(minutes=1)
    with db_factory() as db:
        assert escalate_pending_visits(db, routed_at) == 1
        db.commit()
        visit = db.get(CareVisit, visit_id)
        assert visit.staff_id == room_id and visit.assignment_stage == "room" and visit.shift_id is None
        assert visit.routed_at == routed_at


def test_duty_roster_shift_handoff_and_failed_notice_retry(care, monkeypatch):
    from fastapi import HTTPException

    from app.services.family_care import escalate_pending_visits

    client, db_factory, headers = care
    building_id, room_id, primary_id, substitute_id = prepare_roster_building(care, monkeypatch)
    now = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)
    monkeypatch.setattr(family_care, "utcnow", lambda: now.replace(tzinfo=None))
    assert grant(client, headers, {"request_visit": True}, who=SECOND_OWNER).status_code == 200
    path = f"{BASE}/pilot/{building_id}/roster"
    first = {
        "starts_at": "2026-12-02T08:00:00+08:00",
        "ends_at": "2026-12-02T09:00:00+08:00",
        "primary_staff_id": primary_id,
        "substitute_staff_id": substitute_id,
        "accept_timeout_minutes": 5,
    }
    second = {
        "starts_at": "2026-12-02T09:00:00+08:00",
        "ends_at": "2026-12-02T12:00:00+08:00",
        "primary_staff_id": substitute_id,
        "substitute_staff_id": None,
        "accept_timeout_minutes": 5,
    }
    assert client.put(path, headers=headers["admin"], json={"shifts": [first, second]}).status_code == 200
    response = submit(client, headers, who=SECOND_OWNER)
    assert response.status_code == 200, response.text
    visit_id = response.json()["visit"]["id"]
    with db_factory() as db:
        visit = db.get(CareVisit, visit_id)
        old_shift_id = visit.shift_id
        assert visit.staff_id == primary_id

    handoff_time = now.replace(tzinfo=None) + timedelta(hours=1)
    with db_factory() as db:
        assert escalate_pending_visits(db, handoff_time) == 1
        db.commit()
        visit = db.get(CareVisit, visit_id)
        assert visit.staff_id == substitute_id and visit.shift_id != old_shift_id
        assert visit.routed_at == handoff_time

    timeout_time = handoff_time + timedelta(minutes=5)

    def unavailable(*_args, **_kwargs):
        raise HTTPException(503, "通知暂不可用")

    with monkeypatch.context() as patch:
        patch.setattr(family_care.notify, "send", unavailable)
        with db_factory() as db:
            result = escalate_pending_visits(db, timeout_time)
            assert "通知失败 1 单" in result
            db.commit()
            visit = db.get(CareVisit, visit_id)
            assert visit.staff_id == substitute_id and visit.assignment_stage == "primary"
    with db_factory() as db:
        assert escalate_pending_visits(db, timeout_time) == 1
        db.commit()
        visit = db.get(CareVisit, visit_id)
        assert visit.staff_id == room_id and visit.assignment_stage == "room"
        assert visit.fallback_prompted_at is None
    assert get(client, headers, f"/visits/{visit_id}", SECOND_OWNER).json()["fallback_phone"] == "+8613800000000"
