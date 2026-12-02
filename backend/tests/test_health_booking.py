"""AI 问诊预约：号源与预约（A4-42）、卫生服务中心工作台确认与改约（A4-43）、就诊前一天提醒（A4-44）、
问诊对话 30 天清理（A4-46）。
"""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.health import HealthAppointment, HealthChat, HealthDoctor
from app.models.houses import Building, House, Resident
from app.models.staff import Staff
from app.rules import health as rules
from app.security import create_resident_token, create_token, hash_password
from app.services import health as health_service
from app.services import jobs, notify
from app.timeutil import cn_date, cn_day_start, utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    with SessionLocal() as db:
        building = Building(name="预约测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0201"), House(building=building, unit="1", room="0202")
        db.add_all([a, b])
        db.flush()
        rows = {
            "elder": Resident(house=a, name="预约老人", phone="19977770001", relation="业主", activated=True),
            "son": Resident(house=a, name="预约儿子", phone="19977770002", relation="家属", activated=True),
            "other": Resident(house=b, name="预约别户", phone="19977770003", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def staff(username: str, role: str = "clinic") -> dict[str, str]:
    with SessionLocal() as db:
        s = db.scalar(select(Staff).where(Staff.username == username))
        if s is None:
            s = Staff(username=username, name=username, role=role, password_hash=hash_password("x" * 10))
            db.add(s)
            db.commit()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}


def open_slots(c, who, doctor_name: str = "周涛") -> tuple[int, list[tuple[str, str]]]:
    """某医生能约的号（日期、几点），按时间先后。"""
    data = c.get("/api/health/doctors", headers=auth(who)).json()
    assert len(data["days"]) == rules.BOOK_DAYS
    doctor = next(d for d in data["doctors"] if d["name"] == doctor_name)
    found = []
    for day in data["days"]:
        for s in c.get("/api/health/slots", params={"doctor_id": doctor["id"], "day": day}, headers=auth(who)).json():
            if s["open"] and s["left"] == rules.SLOT_CAPACITY:
                found.append((day, s["at"]))
    return doctor["id"], found


def book(c, who, doctor_id, day, at, **extra):
    return c.post(
        "/api/health/appointments", json={"doctor_id": doctor_id, "day": day, "at": at, **extra}, headers=auth(who)
    )


# ---- 号源与预约（A4-42）----


def test_slots_follow_shifts(c, people):
    data = c.get("/api/health/doctors", headers=auth(people["elder"])).json()
    zhou = next(d for d in data["doctors"] if d["name"] == "周涛")
    assert {s["half"] for s in zhou["shifts"]} == {"pm"}  # 康复科只有下午出诊
    with SessionLocal() as db:
        doctor = db.get(HealthDoctor, zhou["id"])
        monday = date(2026, 11, 16)
        slots = health_service.slots(db, doctor, monday, datetime(2026, 11, 15, tzinfo=UTC).replace(tzinfo=None))
        assert [s["at"] for s in slots] == ["14:00", "14:30", "15:00", "15:30", "16:00", "16:30"]
        assert (
            health_service.slots(
                db, doctor, date(2026, 11, 22), datetime(2026, 11, 15, tzinfo=UTC).replace(tzinfo=None)
            )
            == []
        )  # 周日不出诊
        # 太近的号不能约：14:00 开始的号，13:00 时已经不能约
        near = health_service.slots(db, doctor, monday, cn_day_start(monday) + timedelta(hours=13))
        assert not near[0]["open"] and near[-1]["open"]


def test_book_capacity_and_who(c, people):
    elder, son, other = people["elder"], people["son"], people["other"]
    doctor_id, found = open_slots(c, elder)
    day, at = found[-1]
    first = book(c, elder, doctor_id, day, at, note="想顺便量血压")
    assert first.status_code == 200, first.text
    a = first.json()
    assert a["status"] == "pending" and a["day"] == day and a["at"] == at and a["no"].startswith("H")
    assert book(c, elder, doctor_id, day, at).status_code == 409  # 同一人同一时间不重复约
    # 同一个时段第二个号给儿子自己；满了别人约不上
    second = book(c, son, doctor_id, day, at)
    assert second.status_code == 200
    full = book(c, other, doctor_id, day, at)
    assert full.status_code == 409 and full.json()["detail"] == "这个时段的号约满了，换个时间吧"
    # 同户成员替老人约另一个时段；别户替不了；摘要只能本人随自己的预约交
    day2, at2 = found[0]
    third = book(c, son, doctor_id, day2, at2, resident_id=elder.id)
    assert third.status_code == 200 and third.json()["booked_by"]["name"] == "预约儿子"
    assert third.json()["patient"]["name"] == "预约老人"
    assert book(c, other, doctor_id, day2, at2, resident_id=elder.id).status_code == 404
    summary = dict.fromkeys(rules.SUMMARY_FIELDS, "x")
    r = book(c, son, doctor_id, found[1][0], found[1][1], resident_id=elder.id, summary=summary)
    assert r.status_code == 400
    mine = book(c, elder, doctor_id, found[1][0], found[1][1], summary=summary)
    assert mine.status_code == 200 and mine.json()["summary"]["chief"] == "x"
    assert book(c, elder, doctor_id, "2030-01-01", "14:00").status_code == 400
    assert book(c, elder, doctor_id, day, "09:00").status_code == 400  # 不出诊的时间
    # 老人和儿子都看得到老人的预约，别户看不到
    ids = {a["id"], third.json()["id"]}
    assert ids <= {x["id"] for x in c.get("/api/health/appointments", headers=auth(son)).json()}
    assert not ids & {x["id"] for x in c.get("/api/health/appointments", headers=auth(other)).json()}
    # 儿子取消自己的，号空出来
    cancelled = c.post(f"/api/health/appointments/{second.json()['id']}/cancel", headers=auth(son)).json()
    assert cancelled["status"] == "cancelled"
    assert book(c, other, doctor_id, day, at).status_code == 200
    # 用完把老人的几个预约取消掉，后面的测试从空号开始
    for x in (a["id"], third.json()["id"], mine.json()["id"]):
        c.post(f"/api/health/appointments/{x}/cancel", headers=auth(elder))


def test_cancel_too_late(c, people):
    with SessionLocal() as db:
        elder = db.get(Resident, people["elder"].id)
        doctor = db.scalar(select(HealthDoctor).where(HealthDoctor.name == "赵磊"))
        appt = HealthAppointment(
            resident_id=elder.id, booked_by=elder.id, doctor_id=doctor.id, starts_at=utcnow() + timedelta(hours=1)
        )
        db.add(appt)
        db.commit()
        appt_id = appt.id
    r = c.post(f"/api/health/appointments/{appt_id}/cancel", headers=auth(people["elder"]))
    assert r.status_code == 409 and "不到 2 小时" in r.json()["detail"]


# ---- 卫生服务中心工作台（A4-43）----


def test_desk_confirm_move_answer(c, people):
    elder, son = people["elder"], people["son"]
    desk = staff("qiantai")
    assert c.get("/api/health/desk/appointments", headers=auth(elder)).status_code == 401
    assert c.get("/api/health/desk/appointments", headers=staff("hl-cs", "cs")).status_code == 403
    doctor_id, found = open_slots(c, elder)
    (day, at), (day2, at2) = found[0], found[1]
    appt = book(c, son, doctor_id, day, at, resident_id=elder.id).json()
    listed = c.get("/api/health/desk/appointments", params={"status": "pending", "day": day}, headers=desk).json()
    row = next(x for x in listed["items"] if x["id"] == appt["id"])
    assert row["patient"]["name"] == "预约老人" and row["patient"]["phone_tail"] == "0001"
    assert listed["counts"]["pending"] >= 1

    ok = c.post(f"/api/health/desk/appointments/{appt['id']}/confirm", headers=desk).json()
    assert ok["status"] == "confirmed"
    assert c.post(f"/api/health/desk/appointments/{appt['id']}/confirm", headers=desk).status_code == 409
    with SessionLocal() as db:
        assert notify.sent_to(db, "health", resident_id=elder.id)[-1].title == "预约已确认"
        assert notify.sent_to(db, "health", resident_id=son.id)[-1].title == "预约已确认"  # 约的人也收到

    move = {"day": day2, "at": at2, "reason": "医生那天外出会诊"}
    assert (
        c.post(
            f"/api/health/desk/appointments/{appt['id']}/move", json={**move, "reason": " "}, headers=desk
        ).status_code
        == 400
    )
    moved = c.post(f"/api/health/desk/appointments/{appt['id']}/move", json=move, headers=desk).json()
    assert moved["status"] == "moved" and moved["at"] == at2 and moved["move_reason"] == "医生那天外出会诊"
    with SessionLocal() as db:
        sent = notify.sent_to(db, "health", resident_id=elder.id)
        assert {m.channel for m in sent if m.title.startswith("中心改了")} == {"app", "sms"}
    # 居民同意 → 已确认
    r = c.post(f"/api/health/appointments/{appt['id']}/answer", json={"accept": True}, headers=auth(elder)).json()
    assert r["status"] == "confirmed"
    assert (
        c.post(f"/api/health/appointments/{appt['id']}/answer", json={"accept": True}, headers=auth(elder)).status_code
        == 409
    )
    # 再改一次，这次不同意 → 取消
    c.post(
        f"/api/health/desk/appointments/{appt['id']}/move",
        json={"day": day, "at": at, "reason": "又改回来"},
        headers=desk,
    )
    r = c.post(f"/api/health/appointments/{appt['id']}/answer", json={"accept": False}, headers=auth(son)).json()
    assert r["status"] == "cancelled" and r["cancelled_by"] == "resident"


def test_desk_done_cancel_review(c, people):
    elder = people["elder"]
    desk = staff("qiantai")
    summary = dict.fromkeys(rules.SUMMARY_FIELDS, "头晕")
    with SessionLocal() as db:
        doctor = db.scalar(select(HealthDoctor).where(HealthDoctor.name == "刘敏"))
        past = HealthAppointment(
            resident_id=elder.id,
            booked_by=elder.id,
            doctor_id=doctor.id,
            starts_at=utcnow() - timedelta(hours=1),
            status="confirmed",
            summary=summary,
        )
        future = HealthAppointment(
            resident_id=elder.id, booked_by=elder.id, doctor_id=doctor.id, starts_at=utcnow() + timedelta(days=2)
        )
        db.add_all([past, future])
        db.commit()
        past_id, future_id = past.id, future.id
    assert c.post(f"/api/health/desk/appointments/{future_id}/done", headers=desk).status_code == 409  # 还没到时间
    assert c.post(f"/api/health/desk/appointments/{past_id}/done", headers=desk).json()["status"] == "done"
    r = c.post(f"/api/health/desk/appointments/{past_id}/review", json={"review": "ok"}, headers=desk).json()
    assert r["summary_review"] == "ok" and r["summary"]["chief"] == "头晕"
    assert (
        c.post(f"/api/health/desk/appointments/{future_id}/review", json={"review": "ok"}, headers=desk).status_code
        == 409
    )
    assert (
        c.post(f"/api/health/desk/appointments/{future_id}/cancel", json={"reason": ""}, headers=desk).status_code
        == 400
    )
    r = c.post(f"/api/health/desk/appointments/{future_id}/cancel", json={"reason": "医生请假"}, headers=desk).json()
    assert r["status"] == "cancelled" and r["cancelled_by"] == "clinic"
    with SessionLocal() as db:
        assert notify.sent_to(db, "health", resident_id=elder.id)[-1].title == "中心取消了预约"


def test_overdue_flag():
    created = datetime(2026, 11, 11, 1, tzinfo=UTC).replace(tzinfo=None)
    appt = HealthAppointment(status="pending", created_at=created)
    assert not health_service.overdue(appt, created + rules.CONFIRM_WITHIN)
    assert health_service.overdue(appt, created + rules.CONFIRM_WITHIN + timedelta(minutes=1))


# ---- 就诊前一天提醒（A4-44）----


def test_remind_day_before(c, people):
    elder, son = people["elder"], people["son"]
    with SessionLocal() as db:
        # 提醒任务会扫描全库，选已有预约之后的日期，避开滚动生成的演示预约。
        last_appointment = db.scalar(select(func.max(HealthAppointment.starts_at)))
        reminder_day = cn_date(last_appointment or utcnow())
        now = cn_day_start(reminder_day) + timedelta(hours=18)
        appointment_day = reminder_day + timedelta(days=1)
        tomorrow = cn_day_start(appointment_day)
        doctor = db.scalar(select(HealthDoctor).where(HealthDoctor.name == "刘敏"))
        rows = [
            HealthAppointment(
                resident_id=elder.id, booked_by=son.id, doctor_id=doctor.id, starts_at=tomorrow + timedelta(hours=9)
            ),
            HealthAppointment(
                resident_id=elder.id,
                booked_by=elder.id,
                doctor_id=doctor.id,
                starts_at=tomorrow + timedelta(hours=14),
                status="cancelled",
            ),
            HealthAppointment(
                resident_id=elder.id, booked_by=elder.id, doctor_id=doctor.id, starts_at=tomorrow + timedelta(days=1)
            ),
        ]
        db.add_all(rows)
        db.commit()
        ids = [r.id for r in rows]
    run = jobs.run("health.remind", now)
    assert run.ok and run.count == 1, run.result
    with SessionLocal() as db:
        got = {a.id: a.reminded_at for a in db.scalars(select(HealthAppointment).where(HealthAppointment.id.in_(ids)))}
        assert got[ids[0]] == now and got[ids[1]] is None and got[ids[2]] is None
        sent = [m for m in notify.sent_to(db, "health", resident_id=elder.id) if m.title == "明天要去看病"]
        weekday = "一二三四五六日"[appointment_day.weekday()]
        assert {m.channel for m in sent} == {"app", "sms"}
        assert f"{appointment_day.month}月{appointment_day.day}日 周{weekday} 09:00" in sent[0].body
        assert any(m.title == "明天要去看病" for m in notify.sent_to(db, "health", resident_id=son.id))
        before = len(sent)
    jobs.run("health.remind", now + timedelta(minutes=5))  # 再跑一次不重复提醒
    with SessionLocal() as db:
        again = [m for m in notify.sent_to(db, "health", resident_id=elder.id) if m.title == "明天要去看病"]
        assert len(again) == before
    assert jobs.JOBS["health.remind"].at == rules.REMIND_AT


# ---- 对话保存期（A4-46）----


def test_purge_after_30_days(c, people):
    other = people["other"]
    now = datetime(2026, 12, 20, 19, 10, tzinfo=UTC).replace(tzinfo=None)
    with SessionLocal() as db:
        old = HealthChat(resident_id=other.id, title="旧", messages=[], created_at=now - timedelta(days=30, minutes=1))
        new = HealthChat(resident_id=other.id, title="新", messages=[], created_at=now - timedelta(days=29))
        db.add_all([old, new])
        db.commit()
        old_id, new_id = old.id, new.id
    jobs.run("health.purge", now)
    with SessionLocal() as db:
        assert db.get(HealthChat, old_id) is None
        assert db.get(HealthChat, new_id) is not None
    assert jobs.JOBS["health.purge"].at == rules.PURGE_AT
