"""消息通知通道（A3-24～A3-26）与定时任务框架（A4-25、A4-26），D-119。"""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.jobs import JobRun, JobState
from app.security import create_resident_token
from app.services import jobs, notify


@pytest.fixture
def resident():
    with TestClient(app):  # 启动时灌演示数据
        pass
    with SessionLocal() as db:
        r = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).first()
        db.expunge(r)
        return r


def utc(*a) -> datetime:
    """库里存的不带时区 UTC 时间。"""
    return datetime(*a, tzinfo=UTC).replace(tzinfo=None)


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def test_send_records_every_channel_and_never_fakes_sms(resident):
    with SessionLocal() as db:
        r = db.get(Resident, resident.id)
        out = notify.send(
            db, biz="t-notify", title="该吃药了", body="二甲双胍 1 片", resident=r, channels=("app", "sms", "voice")
        )
        db.commit()
        by = {m.channel: m for m in out}
        assert by["app"].result == "sent" and by["app"].phone == ""
        assert by["sms"].result == "logged" and by["sms"].phone == r.phone and by["sms"].reason  # 不假装发出
        assert by["voice"].cost_fen == 0  # 没发出去不计费
        assert len(notify.sent_to(db, "t-notify", resident_id=r.id)) == 3
        with pytest.raises(ValueError):
            notify.send(db, biz="t", title="x", phone="13800000000", channels=("app",))  # 只有手机号不能发站内信
        with pytest.raises(ValueError):
            notify.send(db, biz="t", title="x", resident=r, phone="1")  # 收件人只能一个


def test_inbox_unread_and_read(resident):
    with TestClient(app) as c, SessionLocal() as db:
        r = db.get(Resident, resident.id)
        m = notify.send(db, biz="t-inbox", title="新政策上架", link="/s/policy/", resident=r)[0]
        db.commit()
        got = c.get("/api/notify/inbox", headers=auth(resident)).json()
        assert got["items"][0]["title"] == "新政策上架" and got["items"][0]["read"] is False
        before = got["unread"]
        assert c.post(f"/api/notify/inbox/{m.id}/read", headers=auth(resident)).status_code == 204
        assert c.get("/api/notify/inbox", headers=auth(resident)).json()["unread"] == before - 1
        assert c.post("/api/notify/inbox/read-all", headers=auth(resident)).status_code == 204
        assert c.get("/api/notify/inbox", headers=auth(resident)).json()["unread"] == 0
        assert c.post("/api/notify/inbox/999999/read", headers=auth(resident)).status_code == 404


# ---- 定时任务 ----

CALLS: list[datetime] = []


@jobs.every("t.every", minutes=10)
def _every(db, now):
    """测试用：每 10 分钟"""
    CALLS.append(now)
    return 3


@jobs.daily("t.daily", "09:00")
def _daily(db, now):
    return "日报发了"


@jobs.every("t.boom", minutes=5)
def _boom(db, now):
    raise RuntimeError("故意出错")


def test_every_runs_on_schedule_and_records():
    t0 = utc(2026, 11, 11, 2, 0)
    CALLS.clear()
    assert jobs.run("t.every", t0, force=False).count == 3  # 第一次见到的间隔任务马上跑
    assert jobs.run("t.every", t0 + timedelta(minutes=5), force=False) is None  # 没到点
    r = jobs.run("t.every", t0 + timedelta(minutes=10), force=False)
    assert r and r.ok and r.result == "处理了 3 条"
    assert [t0, t0 + timedelta(minutes=10)] == CALLS


def test_daily_waits_for_beijing_time():
    t0 = utc(2026, 11, 11, 0, 0)  # 北京 8:00
    assert jobs.run("t.daily", t0, force=False) is None  # 每天的任务第一次见到时等到点
    assert jobs.run("t.daily", utc(2026, 11, 11, 0, 59), force=False) is None
    r = jobs.run("t.daily", utc(2026, 11, 11, 1, 0), force=False)  # 北京 9:00
    assert r and r.result == "日报发了"
    with SessionLocal() as db:
        assert db.get(JobState, "t.daily").next_at == utc(2026, 11, 12, 1, 0)


def test_lock_prevents_second_runner():
    now = utc(2026, 11, 11, 3, 0)
    with SessionLocal() as db:
        jobs.run("t.every", now, db=db)
        db.get(JobState, "t.every").locked_until = now + timedelta(minutes=30)  # 假装别的进程正在跑
        db.commit()
    assert jobs.run("t.every", now + timedelta(minutes=10)) is None
    assert jobs.run("t.every", now + timedelta(minutes=31)) is not None  # 锁过期（进程挂了）后能接着跑


def test_failed_job_is_recorded_and_rescheduled():
    now = utc(2026, 11, 11, 4, 0)
    r = jobs.run("t.boom", now)
    assert r and not r.ok and "故意出错" in r.result
    with SessionLocal() as db:
        st = db.get(JobState, "t.boom")
        assert st.next_at == now + timedelta(minutes=5) and st.locked_until is None
        assert db.scalars(select(JobRun).where(JobRun.name == "t.boom")).first()


def test_admin_job_pages():
    with TestClient(app) as c:
        token = c.post("/api/auth/login", json={"username": "admin", "password": "Hys@2026"}).json()["token"]
        h = {"Authorization": f"Bearer {token}"}
        names = {j["name"] for j in c.get("/api/jobs", headers=h).json()}
        assert {"t.every", "t.daily"} <= names
        assert c.post("/api/jobs/t.daily/run", headers=h).json()["result"] == "日报发了"
        assert c.get("/api/jobs/runs?name=t.daily", headers=h).json()[0]["ok"] is True
        assert c.post("/api/jobs/nope/run", headers=h).status_code == 404
        assert c.get("/api/notify/logs", headers=h).status_code == 200
