"""BE-18：从真实试点的居民接口走到定时转派、值班回执和家属收件箱。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Barrier
from uuid import uuid4

from sqlalchemy import select
from test_family_care_pilot import CARE, allow, invite, set_pilot
from test_family_care_pilot import pilot as pilot

from app import config
from app.models.elders import Elder
from app.models.family_care import CareSubmission, CareVisit
from app.models.medication import TAKEN, Medication, MedicationConsent, MedicationDose, MedicationPlan
from app.models.notify import NotifyMessage
from app.models.tickets import Ticket
from app.rules.medication import CONSENT_VERSION
from app.services import family_care, jobs
from app.timeutil import cn_day_start, iso


def test_pilot_visit_fulfillment_from_concurrent_submission_to_receipt(pilot, monkeypatch):
    client, factory, headers, ids = pilot
    day = date(2026, 12, 2)
    submitted_at = cn_day_start(day) + timedelta(hours=9)
    now = submitted_at
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    monkeypatch.setattr(config, "CARE_BRIEF_MODEL_URL", "")
    patient, child = ids["elder"], ids["child"]
    drug_name, health_note = "回归专用药名", "回归专用健康备注"
    with factory.begin() as db:
        elder = db.get(Elder, 1)
        elder.health_consent, elder.health_note = True, health_note
        drug = Medication(resident_id=patient, name=drug_name, created_by=patient, start_date=day)
        db.add_all([drug, MedicationConsent(resident_id=patient, version=CONSENT_VERSION)])
        db.flush()
        plan = MedicationPlan(medication_id=drug.id, at="08:00")
        db.add(plan)
        db.flush()
        db.add(
            MedicationDose(
                medication_id=drug.id,
                plan_id=plan.id,
                resident_id=patient,
                due_at=cn_day_start(day) + timedelta(hours=8),
                status=TAKEN,
            )
        )
        drug_id = drug.id

    for building in (1, 2):
        assert set_pilot(client, headers, building).status_code == 200
    roster = client.put(
        f"{CARE}/pilot/1/roster",
        headers=headers["admin"],
        json={
            "shifts": [
                {
                    "starts_at": "2026-12-02T08:00:00+08:00",
                    "ends_at": "2026-12-02T12:00:00+08:00",
                    "primary_staff_id": 2,
                    "substitute_staff_id": 3,
                    "accept_timeout_minutes": 5,
                }
            ]
        },
    )
    assert roster.status_code == 200, roster.text
    invitation = invite(client, headers, "10000000004", share=False)
    assert client.post(f"{invitation}/accept", headers=headers["child"]).status_code == 200
    assert allow(client, headers, ids["same"], request_visit=True).status_code == 200
    assert allow(client, headers, child, request_visit=True, medication_rate=True).status_code == 200

    def child_home():
        response = client.get(f"{CARE}/home?focus=1", headers=headers["child"])
        assert response.status_code == 200, response.text
        return response.json()

    limited = child_home()
    assert limited["medication"] == {"total": 1, "completed": 1, "items": [], "updated_at": iso(submitted_at)}
    assert drug_name not in str(limited)
    assert client.get(f"/api/medication/meds/{drug_id}", headers=headers["child"]).status_code == 404
    assert allow(client, headers, child, medication_name=True).status_code == 200
    assert child_home()["medication"]["items"][0]["name"] == drug_name
    assert allow(client, headers, child, medication_name=False).status_code == 200
    assert child_home()["medication"]["items"] == []

    requests = {
        "same": {"request_key": str(uuid4()), "explanation": "打了两次电话没接"},
        "child": {"request_key": str(uuid4()), "explanation": "今天还没收到回复"},
    }

    def submit(who):
        return client.post(f"{CARE}/elders/1/visits", headers=headers[who], json=requests[who])

    gate = Barrier(4)

    def concurrent_submit(who):
        gate.wait(timeout=10)
        return submit(who)

    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(concurrent_submit, ("same", "child", "same", "child")))
    assert all(r.status_code == 200 for r in responses)
    results = [r.json() for r in responses]
    first = results[0]["visit"]
    assert first["state"] == "pending" and first["created_at"] == iso(submitted_at)
    assert all(r["visit"] == first for r in results)
    assert sorted(r["merged"] for r in results) == [False, True, True, True]
    with factory() as db:
        visit = db.scalars(select(CareVisit)).one()
        assert db.scalars(select(Ticket)).one().id == visit.ticket_id and visit.staff_id == 2
        rows = db.scalars(select(CareSubmission).where(CareSubmission.visit_id == visit.id)).all()
        assert {row.family_id for row in rows} == {ids["same"], child} and len(rows) == 2

    visit_id = first["id"]
    duty_path = f"{CARE}/duty/visits/{visit_id}"
    family_path = f"{CARE}/visits/{visit_id}"

    def staff_notices():
        response = client.get("/api/notify/logs?biz=family_care", headers=headers["admin"])
        assert response.status_code == 200
        return [m["target_id"] for m in reversed(response.json()["items"]) if m["target"] == "staff"]

    def family_notices(who):
        response = client.get("/api/notify/inbox", headers=headers[who])
        assert response.status_code == 200
        assert drug_name not in response.text and health_note not in response.text
        return [m["id"] for m in response.json()["items"] if m["link"] == f"/s/elder/care/visit/{visit_id}"]

    def run_scheduler(seconds, expected_count):
        nonlocal now
        now = submitted_at + timedelta(seconds=seconds)
        with factory() as db:
            run = jobs.run("family_care.escalate_visits", now, db=db, force=False)
            assert run is not None and run.ok, run.result if run is not None else "任务未运行"
            assert run.count == expected_count

    assert staff_notices() == [2]
    assert client.get(duty_path, headers=headers["other_duty"]).status_code == 404
    run_scheduler(240, 0)
    assert client.get(duty_path, headers=headers["duty"]).status_code == 200
    run_scheduler(300, 1)
    run_scheduler(360, 0)
    assert staff_notices() == [2, 3]
    assert client.get(duty_path, headers=headers["duty"]).status_code == 404
    assert client.patch(duty_path, headers=headers["duty"], json={"state": "assigned"}).status_code == 404
    replacement = client.get(duty_path, headers=headers["other_duty"])
    assert replacement.status_code == 200
    assert {note["text"] for note in replacement.json()["explanation_timeline"]["items"]} == {
        item["explanation"] for item in requests.values()
    }
    assert drug_name not in replacement.text and health_note not in replacement.text

    def transition(state, **fields):
        return client.patch(duty_path, headers=headers["other_duty"], json={"state": state, **fields})

    assert transition("assigned", reported_at=iso(submitted_at + timedelta(seconds=299))).status_code == 400
    accepted = transition("assigned", reported_at=iso(submitted_at + timedelta(seconds=330)))
    assert accepted.status_code == 200 and accepted.json()["ack_seconds"] == 330
    prior_notices = family_notices("child")
    assert len(prior_notices) == len(family_notices("same")) == 1
    assert client.delete(invitation, headers=headers["elder"]).status_code == 204
    assert client.get(family_path, headers=headers["child"]).status_code == 404
    assert submit("child").status_code == 404
    assert child_home()["guarded"] == []
    assert client.get(duty_path, headers=headers["other_duty"]).json()["callback"] == "10000000002"

    now = submitted_at + timedelta(seconds=375)
    arrived = transition("processing")
    assert arrived.status_code == 200 and arrived.json()["arrive_seconds"] == 45
    run_scheduler(420, 0)
    now = submitted_at + timedelta(seconds=480)
    finished = transition("done", outcome="safe", reported_at=iso(submitted_at + timedelta(seconds=450)))
    assert finished.status_code == 200, finished.text
    receipt = finished.json()
    assert receipt["no"] == first["no"] and receipt["outcome_code"] == "safe"
    assert [receipt[f] for f in ("ack_seconds", "arrive_seconds", "complete_seconds")] == [330, 45, 75]
    assert receipt["backfilled"] is True
    assert client.get(duty_path, headers=headers["other_duty"]).json()["backfilled_stages"] == {
        "assigned": True,
        "processing": False,
        "done": True,
    }
    assert transition("done", outcome="safe").json() == receipt
    assert client.get(family_path, headers=headers["same"]).json() == receipt
    assert submit("same").json() == {"visit": receipt, "merged": True}
    assert client.get(family_path, headers=headers["child"]).status_code == 404
    assert family_notices("child") == prior_notices and len(family_notices("same")) == 3
    assert staff_notices() == [2, 3]
    with factory() as db:
        messages = db.scalars(select(NotifyMessage).where(NotifyMessage.biz == "family_care")).all()
        assert len(messages) == 6 and {m.channel for m in messages} == {"app"}
