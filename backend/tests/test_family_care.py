from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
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
from app.models.family_care import CareSubmission, CareVisit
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
        db.get(CareVisit, visit_id).ticket.created_at -= timedelta(minutes=12)
        db.commit()
    assert get(client, headers, f"/visits/{visit_id}", FAMILY).json()["waiting"] is True
    assert advance(client, headers, visit_id, "processing").status_code == 409
    early = iso(utcnow() - timedelta(days=1))
    assert advance(client, headers, visit_id, "assigned", reported_at=early).status_code == 400
    backfilled = iso(utcnow() - timedelta(minutes=1))
    assert advance(client, headers, visit_id, "assigned", reported_at=backfilled).json()["accepted_at"] == backfilled
    assert advance(client, headers, visit_id, "processing").json()["arrived_at"]
    if outcome == "referred":
        assert advance(client, headers, visit_id, "done", outcome=outcome).status_code == 400
    finished = advance(client, headers, visit_id, "done", outcome=outcome, **extra).json()
    assert finished["outcome"] == label and finished["replied_at"]
    assert advance(client, headers, visit_id, "done", outcome=outcome, **extra).json() == finished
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
    visit = submit(client, headers).json()["visit"]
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
