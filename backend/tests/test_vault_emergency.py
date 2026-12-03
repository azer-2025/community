from datetime import timedelta
from secrets import token_hex

import pytest
from sqlalchemy import select
from test_family_care_pilot import invite, set_pilot
from test_family_care_pilot import pilot as pilot
from test_vault_capsule import AGREE, CAPSULE, CARD, CONSENT

from app import config
from app.models.alerts import Alert
from app.models.elders import FamilyContact
from app.models.medication import Medication, MedicationConsent
from app.models.notify import NotifyMessage
from app.models.staff import Staff
from app.models.vault import VaultEmergencyReceipt, VaultEmergencyToken
from app.rules import medication as medication_rules
from app.rules import vault as rules
from app.services import eldercare, family_care, jobs, vault_emergency
from app.timeutil import cn_date, cn_day_start, iso, utcnow

API = "/api/vault/emergency"
UNLOCK = f"{API}/unlock"


@pytest.fixture
def scenario(pilot, monkeypatch):
    client, factory, headers, ids = pilot
    # 用真实当前时间（北京时区）：写死当天 09:00 的话，跑到 11:00 之后带 2 小时有效期的用例就会
    # 因为「有效期已满」失败（2026-12-03 第三次踩到，前两次见 #277 和 issue #276）
    now = utcnow() + timedelta(hours=8)
    monkeypatch.setattr(vault_emergency, "utcnow", lambda: now)
    monkeypatch.setattr(config, "VAULT_MASTER_KEY", token_hex(32))
    for building in (1, 2):
        assert set_pilot(client, headers, building).status_code == 200
    with factory.begin() as db:
        for i, who in enumerate(("same", "child", "tenant"), 1):
            db.add(FamilyContact(elder_id=1, name=who, phone=f"1000000{ids[who]:04d}", relation="子女", priority=i))
    invitation = invite(client, headers, f"1000000{ids['child']:04d}", share=False)
    assert client.post(f"{invitation}/accept", headers=headers["child"]).status_code == 200
    assert client.post(CONSENT, headers=headers["elder"], json=AGREE).status_code == 200
    assert client.put(CAPSULE, headers=headers["elder"], json=CARD).status_code == 200

    def alert(kind="fall", status="open"):
        with factory.begin() as db:
            row = Alert(elder_id=1, kind=kind, status=status, created_at=now)
            db.add(row)
            db.flush()
            return row.id

    return client, factory, headers, ids, now, alert, invitation


def enabled(client, headers, alert_id, **fields):
    result = client.post(UNLOCK, headers=headers, json={"alert_id": alert_id, **fields})
    assert result.status_code == 200, result.text
    return result.json()


def test_family_grant_scope_live_medication_and_cancellation(scenario):
    client, factory, headers, ids, now, alert, _ = scenario
    alert_id = alert()
    for who in ("elder", "tenant", "stranger"):
        assert client.post(UNLOCK, headers=headers[who], json={"alert_id": alert_id}).status_code == 404
    assert client.post(UNLOCK, headers=headers["same"], json={"alert_id": alert("no_checkin")}).status_code == 410
    assert client.post(UNLOCK, headers=headers["same"], json={"alert_id": 9000}).status_code == 404

    day = cn_date(now)
    with factory.begin() as db:
        patient = ids["elder"]
        db.add(MedicationConsent(resident_id=patient, version=medication_rules.CONSENT_VERSION))
        for name, values in [
            ("活跃药", {"times_per_day": 2, "spec": "测试规格"}),
            ("已停药", {"stopped_at": now}),
            ("过期药", {"end_date": day - timedelta(days=1)}),
            ("未来药", {"start_date": day + timedelta(days=1)}),
            ("他人药", {"resident_id": ids["same"]}),
        ]:
            db.add(
                Medication(
                    **({"resident_id": patient, "created_by": patient, "name": name, "start_date": day} | values)
                )
            )

    grant = enabled(client, headers["child"], alert_id, approved_fields=["allergies", "active_medications"])
    path = f"{API}/{grant['token']}"
    assert grant["remaining_seconds"] == 7200
    assert client.get(f"{UNLOCK}?alert_id={alert_id}", headers=headers["child"]).json() == grant
    assert client.get(f"{UNLOCK}?alert_id={alert_id}", headers=headers["same"]).json() == {"active": False}
    for who, status in ((None, 401), ("child", 401), ("admin", 403), ("other_duty", 403)):
        denied = client.get(path, headers=headers[who] if who else {})
        assert denied.status_code == status
        assert denied.headers["Cache-Control"] == "private, no-store"
        assert "活跃药" not in denied.text
    with factory() as db:
        assert db.scalars(select(VaultEmergencyReceipt)).first() is None

    response = client.get(path, headers=headers["duty"])
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.headers["Referrer-Policy"] == "no-referrer"
    data = response.json()
    assert data["allergies"] == CARD["allergies"]
    assert not {"conditions", "entry_guide", "source", "include_active_medications"} & data.keys()
    assert data["active_medications"] == [{"name": "活跃药", "spec": "测试规格", "frequency": "每日 2 次"}]

    with factory.begin() as db:
        row = db.scalar(select(Medication).where(Medication.name == "活跃药"))
        row.stopped_at = now
    assert client.get(path, headers=headers["duty"]).json()["active_medications"] == []
    with factory.begin() as db:
        db.delete(db.scalar(select(MedicationConsent).filter_by(resident_id=ids["elder"])))
    assert "active_medications" not in client.get(path, headers=headers["duty"]).json()
    assert (
        client.put(CAPSULE, headers=headers["elder"], json={**CARD, "include_active_medications": False}).status_code
        == 200
    )
    assert "active_medications" not in client.get(path, headers=headers["duty"]).json()
    with factory() as db:
        token = db.scalars(select(VaultEmergencyToken)).one()
        assert token.token_hash != grant["token"]
        assert db.scalars(select(NotifyMessage).where(NotifyMessage.biz == vault_emergency.BIZ)).first() is None
    assert client.get(f"{API}/receipts", headers=headers["child"]).json()["items"] == []
    first = client.get(f"{API}/receipts", headers=headers["elder"]).json()["items"]
    assert len(first) == 1
    assert set(first[0]["approved_fields"]) == {"严重过敏原", "本地在服药物"}
    assert first[0]["destroyed_at"] is None

    cancelled = client.post(f"/api/eldercare/alerts/{alert_id}/safe", headers=headers["elder"])
    assert cancelled.status_code == 200, cancelled.text
    closed = client.get(path, headers=headers["duty"])
    assert closed.status_code == 410 and closed.json()["code"] == "gone"
    last = client.get(CAPSULE, headers=headers["elder"]).json()["receipts"][0]
    assert last["destroyed_at"] and last["destroy_reason"] == rules.EMERGENCY_END["closed"]
    with factory() as db:
        notices = db.scalars(select(NotifyMessage).filter_by(biz=vault_emergency.BIZ)).all()
        assert {row.target_id for row in notices} == {ids["elder"], ids["same"], ids["child"]}
        assert len(notices) == 3
        for row in notices:
            assert "值班员" in row.body and f"#{alert_id}" in row.body
            assert "活跃药" not in row.body and grant["token"] not in row.body


def test_grant_is_bound_to_its_original_alert(scenario):
    client, _, headers, _, _, alert, _ = scenario
    first, second = alert("fall"), alert("sos")
    first_grant = enabled(client, headers["child"], first, approved_fields=["blood_type"])
    second_grant = enabled(client, headers["child"], second, approved_fields=["allergies"])
    first_path = f"{API}/{first_grant['token']}"
    second_path = f"{API}/{second_grant['token']}"
    first_card = client.get(first_path, headers=headers["duty"]).json()
    second_card = client.get(second_path, headers=headers["duty"]).json()
    assert first_card["alert_id"] == first and "allergies" not in first_card
    assert second_card["alert_id"] == second and "blood_type" not in second_card
    assert client.post(f"/api/eldercare/alerts/{first}/safe", headers=headers["elder"]).status_code == 200
    assert client.get(first_path, headers=headers["duty"]).status_code == 410
    assert client.get(second_path, headers=headers["duty"]).json()["alert_id"] == second


def test_real_escalation_duty_handoff_and_exact_expiry(scenario, monkeypatch):
    client, factory, headers, _, now, alert, _ = scenario
    alert_id = alert("sos")
    assert client.post(f"{API}/duty/{alert_id}", headers=headers["duty"]).status_code == 403
    with factory() as db:
        assert eldercare.escalate_due(db, now + timedelta(seconds=30)) == 1
        db.commit()
    now += timedelta(seconds=30)
    monkeypatch.setattr(vault_emergency, "utcnow", lambda: now)
    assert client.post(f"{API}/duty/{alert_id}", headers=headers["duty"]).status_code == 403
    assert (
        client.put(CAPSULE, headers=headers["elder"], json={**CARD, "allow_auto_break_glass": True}).status_code == 200
    )
    monkeypatch.setattr(family_care, "utcnow", lambda: now)
    roster = client.put(
        "/api/family-care/pilot/1/roster",
        headers=headers["admin"],
        json={
            "shifts": [
                {
                    # 用真实当前时间（北京时区）造时段：写死 09:00 的话，CI 跑到 09:01 之后就会
                    # 因为「结束时间已经过去」被 400 拒掉（2026-12-03 踩到）。语义不变：窗口仍覆盖 now 之后的交接点
                    "starts_at": iso(utcnow() + timedelta(hours=8) - timedelta(minutes=2)),
                    "ends_at": iso(utcnow() + timedelta(hours=8) + timedelta(minutes=30)),
                    "primary_staff_id": 2,
                    "substitute_staff_id": 3,
                    "accept_timeout_minutes": 5,
                },
                {
                    "starts_at": iso(now + timedelta(minutes=1)),
                    "ends_at": iso(now + timedelta(hours=3)),
                    "primary_staff_id": 3,
                    "substitute_staff_id": 2,
                    "accept_timeout_minutes": 5,
                },
            ]
        },
    )
    assert roster.status_code == 200, roster.text
    opened = client.post(f"{API}/duty/{alert_id}", headers=headers["duty"])
    assert opened.status_code == 200, opened.text
    grant = opened.json()
    path = f"{API}/{grant['token']}"
    assert client.get(path, headers=headers["duty"]).status_code == 200
    assert client.get(path, headers=headers["other_duty"]).status_code == 403
    monkeypatch.setattr(vault_emergency, "utcnow", lambda: now + timedelta(minutes=1))
    assert client.get(path, headers=headers["duty"]).status_code == 403
    assert client.get(path, headers=headers["other_duty"]).status_code == 200
    with factory.begin() as db:
        db.get(Staff, 3).token_version += 1
    assert client.get(path, headers=headers["other_duty"]).status_code == 401

    monkeypatch.setattr(vault_emergency, "utcnow", lambda: now + rules.EMERGENCY_TTL - timedelta(microseconds=1))
    with factory.begin() as db:
        db.get(Staff, 3).active = False
    almost_expired = client.get(path, headers=headers["duty"])
    assert almost_expired.status_code == 200 and almost_expired.json()["remaining_milliseconds"] == 0
    boundary = now + rules.EMERGENCY_TTL
    monkeypatch.setattr(vault_emergency, "utcnow", lambda: boundary)
    assert client.get(path, headers=headers["duty"]).status_code == 410
    assert client.post(f"{API}/duty/{alert_id}", headers=headers["duty"]).status_code == 410
    with factory() as db:
        expired = jobs.run("vault.emergency_expire", boundary, db=db)
        assert expired.ok and expired.count == 1
        assert all(row.destroyed_at == boundary for row in db.scalars(select(VaultEmergencyReceipt)))
    assert client.get(f"{API}/receipts", headers=headers["elder"]).json()["items"][0]["destroyed_at"] == iso(boundary)


@pytest.mark.parametrize("end", ["family", "invite", "consent", "handled", "automatic"])
def test_each_revocation_path_denies_old_link(scenario, end):
    client, _, headers, _, _, alert, invitation = scenario
    alert_id = alert("sos", "escalated" if end == "automatic" else "open")
    if end == "automatic":
        # 使用正式升级处理器设置升级时刻。
        client_, factory, _, _, now, _, _ = scenario
        with factory.begin() as db:
            db.get(Alert, alert_id).escalated_at = now
        assert (
            client_.put(CAPSULE, headers=headers["elder"], json={**CARD, "allow_auto_break_glass": True}).status_code
            == 200
        )
        grant = client.post(f"{API}/duty/{alert_id}", headers=headers["duty"]).json()
    else:
        grant = enabled(client, headers["child"], alert_id)
    path = f"{API}/{grant['token']}"
    assert client.get(path, headers=headers["duty"]).status_code == 200
    if end == "family":
        response = client.delete(f"{UNLOCK}?alert_id={alert_id}", headers=headers["child"])
    elif end == "invite":
        response = client.delete(invitation, headers=headers["elder"])
    elif end == "consent":
        response = client.delete(CONSENT, headers=headers["elder"])
    elif end == "handled":
        response = client.post(f"/api/alerts/{alert_id}/handle", headers=headers["duty"], json={"outcome": "误触"})
    else:
        response = client.put(CAPSULE, headers=headers["elder"], json=CARD)
    assert response.status_code in (200, 204), response.text
    assert client.get(path, headers=headers["duty"]).status_code == 410
    assert client.get(f"{API}/receipts", headers=headers["elder"]).json()["items"][0]["destroyed_at"]
    if end == "consent":
        assert client.post(CONSENT, headers=headers["elder"], json=AGREE).status_code == 200
        assert client.put(CAPSULE, headers=headers["elder"], json=CARD).status_code == 200
        replacement = enabled(client, headers["child"], alert_id)
        assert replacement["token"] != grant["token"]
        assert client.get(path, headers=headers["duty"]).status_code == 410
