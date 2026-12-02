"""AI 银发守护居民端（D-138）：呼救全链路、30 秒升级、家属确认、跌倒、两段式未报平安、外出暂停、家属权限、设备事件。"""

import itertools
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.alerts import Alert
from app.models.elders import Elder, FamilyContact
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.models.tickets import Ticket
from app.rules import eldercare as rules
from app.security import create_resident_token
from app.services import eldercare, jobs
from app.timeutil import cn_date, cn_day_start, iso, utcnow

_n = itertools.count()
SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
HOLD = {"held_ms": 2100}


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def make_home(consent: bool = True, checkin_time: str = "09:00") -> dict:
    """老人（绑定了居民端）；住另一套房的儿子（第一联系人，绑定了居民端）；女儿只登记了手机号；不相干的邻居。"""
    n = next(_n)
    with SessionLocal() as db:
        b = Building(name=f"银发测试楼{n}")
        db.add(b)
        db.flush()
        h1, h2, h3 = (House(building=b, unit="1", room=f"010{i}") for i in (1, 2, 3))
        db.add_all([h1, h2, h3])
        db.flush()
        rows = {
            "elder": Resident(house=h1, name="银发老人", phone=f"1966660{n:02d}01", relation="业主", activated=True),
            "son": Resident(house=h2, name="银发儿子", phone=f"1966660{n:02d}02", relation="业主", activated=True),
            "other": Resident(house=h3, name="隔壁邻居", phone=f"1966660{n:02d}03", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        elder = Elder(
            house_id=h1.id,
            resident_id=rows["elder"].id,
            name="银发老人",
            age=80,
            phone=rows["elder"].phone,
            device_id=f"SOS-T{n:03d}",
            checkin_time=checkin_time,
            consent_at=utcnow() if consent else None,
        )
        db.add(elder)
        db.flush()
        db.add_all(
            [
                FamilyContact(elder_id=elder.id, name="银发儿子", phone=rows["son"].phone, relation="儿子", priority=1),
                FamilyContact(
                    elder_id=elder.id, name="银发女儿", phone=f"1966660{n:02d}09", relation="女儿", priority=2
                ),
            ]
        )
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return {**rows, "elder_id": elder.id, "device": f"SOS-T{n:03d}", "daughter": f"1966660{n:02d}09"}


def msgs(**where) -> list[NotifyMessage]:
    with SessionLocal() as db:
        q = select(NotifyMessage).where(NotifyMessage.biz == "eldercare")
        for k, v in where.items():
            q = q.where(getattr(NotifyMessage, k) == v)
        return list(db.scalars(q.order_by(NotifyMessage.id)))


def created(alert: dict) -> datetime:
    return datetime.fromisoformat(alert["created_at"].removesuffix("Z"))


def test_sos_full_chain_escalates_after_30s(c):
    h = make_home()
    me = auth(h["elder"])
    assert c.post("/api/eldercare/sos", json={"held_ms": 500}, headers=me).status_code == 400  # 没按够 2 秒
    a = c.post("/api/eldercare/sos", json=HOLD, headers=me).json()
    assert a["kind"] == "sos" and a["status"] == "notified" and a["ticket"] is None
    # 立即通知家属：儿子电话 + 短信 + 站内信，女儿没绑定只有短信
    son = {m.channel for m in msgs(target="resident", target_id=h["son"].id)}
    assert son == {"app", "sms", "voice"}
    assert {m.channel for m in msgs(phone=h["daughter"])} == {"sms"}
    # 家属在居民端看到告警
    home = c.get("/api/eldercare/home", headers=auth(h["son"])).json()
    mine = next(e for e in home["guarded"] if e["id"] == h["elder_id"])
    assert mine["active_alert"]["id"] == a["id"] and mine["relation"] == "儿子"
    # 再按一次并进同一条
    again = c.post("/api/eldercare/sos", json=HOLD, headers=me).json()
    assert again["id"] == a["id"]

    # 29 秒还不升级，30 秒升级值班 + 特急工单
    jobs.run("eldercare.escalate", created(a) + rules.SOS_ESCALATE_AFTER - timedelta(seconds=1))
    assert c.get(f"/api/eldercare/alerts/{a['id']}", headers=me).json()["status"] == "notified"
    jobs.run("eldercare.escalate", created(a) + rules.SOS_ESCALATE_AFTER + timedelta(seconds=1))
    d = c.get(f"/api/eldercare/alerts/{a['id']}", headers=auth(h["son"])).json()
    assert d["status"] == "escalated" and d["ticket"]
    with SessionLocal() as db:
        t = db.get(Ticket, db.get(Alert, a["id"]).ticket_id)
        assert t.urgency == "critical" and t.source == "alarm" and t.house_id == h["elder"].house_id
    keys = {s["key"]: s["done"] for s in d["stages"]}
    assert keys == {"raise": True, "notify": True, "escalate": True, "ticket": True, "result": False}
    # 升级后家属再点确认，只记一笔，状态不变
    d = c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "handle"}, headers=auth(h["son"])).json()
    assert d["status"] == "escalated" and d["acked_by"] == "儿子 银发儿子"


def test_family_ack_stops_escalation(c):
    h = make_home()
    r = c.post(
        "/api/internal/eldercare/devices/events", json={"device_id": h["device"], "type": "sos"}, headers=SERVICE
    )
    a = r.json()["alert"]
    assert a["status"] == "notified"
    # 老人本人不能替家属确认；不对的选项被拒
    assert (
        c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "know"}, headers=auth(h["elder"])).status_code
        == 403
    )
    son = auth(h["son"])
    assert c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "x"}, headers=son).status_code == 400
    assert (
        c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "false_alarm"}, headers=son).status_code == 400
    )
    d = c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "know"}, headers=son).json()
    assert d["status"] == "acked" and d["ack_action"] == "know"
    jobs.run("eldercare.escalate", created(a) + timedelta(minutes=5))
    d = c.get(f"/api/eldercare/alerts/{a['id']}", headers=son).json()
    assert d["status"] == "acked" and d["ticket"] is None and d["escalated_at"] is None


def test_family_permissions(c):
    h = make_home()
    a = c.post("/api/eldercare/sos", json=HOLD, headers=auth(h["elder"])).json()
    other = auth(h["other"])
    assert not any(e["id"] == h["elder_id"] for e in c.get("/api/eldercare/home", headers=other).json()["guarded"])
    assert c.get(f"/api/eldercare/elders/{h['elder_id']}", headers=other).status_code == 404
    assert c.get(f"/api/eldercare/alerts/{a['id']}", headers=other).status_code == 404
    assert c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "know"}, headers=other).status_code == 404
    away = {"start": "2030-01-01", "end": "2030-01-03"}
    assert c.put(f"/api/eldercare/elders/{h['elder_id']}/away", json=away, headers=other).status_code == 404
    # 内部接口只认服务令牌
    body = {"device_id": h["device"], "type": "heartbeat"}
    assert c.post("/api/internal/eldercare/devices/events", json=body, headers=other).status_code == 401
    # 没签授权书：老人不能用呼救，家属也看不到
    h2 = make_home(consent=False)
    assert c.post("/api/eldercare/sos", json=HOLD, headers=auth(h2["elder"])).status_code == 403
    assert c.get(f"/api/eldercare/elders/{h2['elder_id']}", headers=auth(h2["son"])).status_code == 404
    assert c.get("/api/eldercare/home", headers=auth(h2["son"])).json()["guarded"] == []


def test_fall_false_alarm_and_elder_safe(c):
    h = make_home()
    me, son = auth(h["elder"]), auth(h["son"])
    a = c.post("/api/eldercare/demo/fall", headers=me).json()
    assert a["kind"] == "fall" and a["can_safe"]
    assert any("问老人本人" in e["text"] for e in a["events"])
    d = c.post(f"/api/eldercare/alerts/{a['id']}/ack", json={"action": "false_alarm"}, headers=son).json()
    assert d["status"] == "cancelled"
    jobs.run("eldercare.escalate", created(a) + timedelta(minutes=1))
    assert c.get(f"/api/eldercare/alerts/{a['id']}", headers=son).json()["ticket"] is None
    # 老人自己点「我没事」
    r = c.post(
        "/api/internal/eldercare/devices/events", json={"device_id": h["device"], "type": "fall"}, headers=SERVICE
    )
    b = r.json()["alert"]
    assert b["id"] != a["id"]
    assert c.post(f"/api/eldercare/alerts/{b['id']}/safe", headers=son).status_code == 403
    assert c.post(f"/api/eldercare/alerts/{b['id']}/safe", headers=me).json()["status"] == "cancelled"
    # 呼救不能自己取消
    s = c.post("/api/eldercare/sos", json=HOLD, headers=me).json()
    assert c.post(f"/api/eldercare/alerts/{s['id']}/safe", headers=me).status_code == 400


def _day_at(day: date, hm: str, plus: timedelta) -> datetime:
    hh, mm = (int(x) for x in hm.split(":"))
    return cn_day_start(day) + timedelta(hours=hh, minutes=mm) + plus


def _no_checkin(elder_id: int) -> list[Alert]:
    with SessionLocal() as db:
        return list(db.scalars(select(Alert).where(Alert.elder_id == elder_id, Alert.kind == "no_checkin")))


def test_checkin_two_stage(c):
    h = make_home(checkin_time="07:10")
    day = date(2031, 3, 5)
    jobs.run("eldercare.checkin", _day_at(day, "07:10", rules.CHECKIN_REMIND_AFTER - timedelta(minutes=1)))
    assert msgs(target="resident", target_id=h["elder"].id) == []
    # 第一段：提醒老人本人（站内信 + 电话）
    t1 = _day_at(day, "07:10", rules.CHECKIN_REMIND_AFTER)
    jobs.run("eldercare.checkin", t1)
    assert {m.channel for m in msgs(target="resident", target_id=h["elder"].id)} == {"app"}
    assert {m.channel for m in msgs(phone=h["elder"].phone)} == {"voice"}
    assert _no_checkin(h["elder_id"]) == []
    jobs.run("eldercare.checkin", t1 + rules.CHECKIN_FAMILY_AFTER - timedelta(minutes=1))
    assert _no_checkin(h["elder_id"]) == []
    # 第二段：建「未报平安」告警通知家属，不重复建
    jobs.run("eldercare.checkin", t1 + rules.CHECKIN_FAMILY_AFTER)
    jobs.run("eldercare.checkin", t1 + rules.CHECKIN_FAMILY_AFTER + timedelta(minutes=5))
    alerts = _no_checkin(h["elder_id"])
    assert len(alerts) == 1 and alerts[0].status == "notified"
    assert any(m.title.endswith("还没报平安") for m in msgs(target="resident", target_id=h["son"].id))
    # 家属没确认，再过一段升级值班（不建工单）
    jobs.run("eldercare.escalate", alerts[0].created_at + rules.CHECKIN_ESCALATE_AFTER)
    with SessionLocal() as db:
        a = db.get(Alert, alerts[0].id)
        assert a.status == "escalated" and a.ticket_id is None


def test_checkin_clears_alert(c):
    h = make_home(checkin_time="08:00")
    now = utcnow()
    # 今天的报平安时间设成已经过了一个多小时，先跑两段
    hm = (now + timedelta(hours=8) - timedelta(minutes=70)).strftime("%H:%M")
    with SessionLocal() as db:
        db.get(Elder, h["elder_id"]).checkin_time = hm
        db.commit()
    if (now + timedelta(hours=8)).hour < 2:
        pytest.skip("北京时间凌晨跑不出今天过点的情形")
    jobs.run("eldercare.checkin", now)
    jobs.run("eldercare.checkin", now + rules.CHECKIN_FAMILY_AFTER)
    assert len(_no_checkin(h["elder_id"])) == 1
    st = c.post("/api/eldercare/checkin", headers=auth(h["elder"])).json()
    assert st["checked_in_today"] and st["checkin_state"] == "done"
    assert _no_checkin(h["elder_id"])[0].status == "cancelled"


def test_checkin_continues_across_device_app_and_voice_receipts(c, monkeypatch):
    h = make_home()
    today = date(2026, 12, 2)
    now = cn_day_start(today) + timedelta(hours=23, minutes=58)
    monkeypatch.setattr(eldercare, "utcnow", lambda: now)
    with SessionLocal() as db:
        db.add(Alert(elder_id=h["elder_id"], kind="no_checkin", status="open", created_at=now - timedelta(minutes=1)))
        db.add(
            NotifyMessage(
                target="resident",
                target_id=h["elder"].id,
                phone=h["elder"].phone,
                biz=rules.MANUAL_FAMILY_REMINDER_BIZ,
                title="家人提醒您报平安",
                result="sent",
                channel="voice",
                provider="aliyun",
                provider_msg_id="eldercare-test-call",
                created_at=now,
            )
        )
        db.commit()

    device_url = "/api/internal/eldercare/devices/events"
    device = {"device_id": h["device"], "type": "checkin", "at": iso(now)}
    assert c.post(device_url, headers=SERVICE, json=device).status_code == 200
    assert c.post(device_url, headers=SERVICE, json=device).status_code == 200
    now += timedelta(minutes=1)
    assert c.post("/api/eldercare/checkin", headers=auth(h["elder"])).status_code == 200
    with SessionLocal() as db:
        elder = db.get(Elder, h["elder_id"])
        assert (elder.last_checkin, elder.last_checkin_at, elder.last_checkin_source) == (today, now, "在居民端")
    assert _no_checkin(h["elder_id"])[0].status == "cancelled"
    assert [message.title for message in msgs(target_id=h["son"].id)] == ["银发老人报平安了"]

    now += timedelta(minutes=2)
    voice_url = "/api/internal/eldercare/checkin/voice"
    receipt = {"call_id": "eldercare-test-call", "key": rules.VOICE_CHECKIN_KEY, "confirmed_at": iso(now)}
    assert c.post(voice_url, headers=auth(h["son"]), json=receipt).status_code == 401
    assert c.post(voice_url, headers=SERVICE, json={**receipt, "call_id": "unknown"}).status_code == 404
    assert c.post(voice_url, headers=SERVICE, json={**receipt, "key": "2"}).status_code == 400
    assert c.post(voice_url, headers=SERVICE, json=receipt).json() == {"status": "confirmed"}
    confirmed = now
    now += timedelta(minutes=1)
    assert c.post(voice_url, headers=SERVICE, json=receipt).status_code == 200
    assert c.post(device_url, headers=SERVICE, json=device).status_code == 200
    now += rules.VOICE_CHECKIN_WINDOW
    expired = now.replace(tzinfo=UTC).isoformat()
    assert c.post(voice_url, headers=SERVICE, json={**receipt, "confirmed_at": expired}).status_code == 400
    with SessionLocal() as db:
        elder = db.get(Elder, h["elder_id"])
        assert (elder.last_checkin, elder.last_checkin_at, elder.last_checkin_source) == (
            cn_date(now),
            confirmed,
            "电话按键",
        )


def test_away_pauses_reminders(c):
    h = make_home(checkin_time="09:00")
    son = auth(h["son"])
    url = f"/api/eldercare/elders/{h['elder_id']}/away"
    assert c.put(url, json={"start": "2031-04-03", "end": "2031-04-01"}, headers=son).status_code == 400
    too_long = {"start": "2031-04-01", "end": "2031-07-01"}
    assert c.put(url, json=too_long, headers=son).status_code == 400
    st = c.put(url, json={"start": "2031-04-01", "end": "2031-04-05", "note": "去女儿家"}, headers=son).json()
    assert st["away"]["note"] == "去女儿家"
    day = date(2031, 4, 3)
    for minutes in (40, 80, 120, 200):
        jobs.run("eldercare.checkin", _day_at(day, "09:00", timedelta(minutes=minutes)))
    assert msgs(target="resident", target_id=h["elder"].id) == []
    assert _no_checkin(h["elder_id"]) == []
    # 暂停结束后照常提醒；老人本人也能取消暂停
    jobs.run("eldercare.checkin", _day_at(date(2031, 4, 6), "09:00", timedelta(minutes=40)))
    assert len(msgs(target="resident", target_id=h["elder"].id)) == 1
    assert c.delete(url, headers=auth(h["elder"])).json()["away"] is None


def test_device_heartbeat_and_unknown(c):
    h = make_home()
    body = {"device_id": h["device"], "type": "heartbeat", "battery": 64}
    assert c.post("/api/internal/eldercare/devices/events", json=body, headers=SERVICE).status_code == 200
    st = c.get(f"/api/eldercare/elders/{h['elder_id']}", headers=auth(h["son"])).json()
    assert st["device"]["online"] and st["device"]["battery"] == 64
    body = {"device_id": "NOPE-1", "type": "sos"}
    assert c.post("/api/internal/eldercare/devices/events", json=body, headers=SERVICE).status_code == 404
    body = {"device_id": h["device"], "type": "checkin"}
    c.post("/api/internal/eldercare/devices/events", json=body, headers=SERVICE)
    assert c.get(f"/api/eldercare/elders/{h['elder_id']}", headers=auth(h["son"])).json()["checked_in_today"]


def test_demo_switch_to_elder(c):
    h = make_home()
    r = c.post(f"/api/eldercare/demo/as/{h['elder_id']}", headers=auth(h["son"])).json()
    me = c.get("/api/eldercare/home", headers={"Authorization": f"Bearer {r['token']}"}).json()["me"]
    assert me["id"] == h["elder_id"]
    assert c.post(f"/api/eldercare/demo/as/{h['elder_id']}", headers=auth(h["other"])).status_code == 404
