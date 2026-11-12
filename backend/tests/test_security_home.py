"""AI 家庭安防（A3-61、A3-62，D-104、D-137）：绑定设备（编号、类型、别家绑过的不能绑）、只看自己家的、布防撤防决定推不推、
内部接口收事件和截图（只认服务令牌）、事件推同户成员、紧急燃气烟感建特急工单且不重复建、标已处理 / 误报、
演示环境模拟一个事件、看图说明（假的看图模型）、截图过保存期删除。"""

import io
import itertools
from datetime import timedelta

import pytest
from community_fixtures import FILES, fake_storage, jpeg
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.ai import vision
from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.notify import NotifyMessage
from app.models.security_home import SecurityEvent
from app.models.tickets import Ticket
from app.routers import security_home as router
from app.rules import security_home as rules
from app.security import create_resident_token
from app.services import jobs
from app.timeutil import utcnow

N = itertools.count(1)
SVC = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    with TestClient(app) as client:
        yield client


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def home() -> dict:
    """我家（业主、家属同组；租户另一组）和邻居家。"""
    n = next(N)
    with SessionLocal() as db:
        b = Building(name=f"安防测试楼{n}")
        db.add(b)
        db.flush()
        mine, other = House(building=b, unit="1", room="0101"), House(building=b, unit="1", room="0102")
        db.add_all([mine, other])
        db.flush()
        me = Resident(house=mine, name="安防业主", phone=f"1997700{n:02d}01", relation="业主", activated=True)
        kin = Resident(house=mine, name="安防家属", phone=f"1997700{n:02d}02", relation="家属", activated=True)
        tenant = Resident(house=mine, name="安防租户", phone=f"1997700{n:02d}03", relation="租户", activated=True)
        nb = Resident(house=other, name="安防邻居", phone=f"1997700{n:02d}04", relation="业主", activated=True)
        db.add_all([me, kin, tenant, nb])
        db.commit()
        out = {"me": me, "kin": kin, "tenant": tenant, "nb": nb, "n": n}
        for v in (me, kin, tenant, nb):
            db.refresh(v)
        db.expunge_all()
    return out


def bind(c, who, kind: str, no: str, name: str = "") -> dict:
    r = c.post("/api/security/devices", json={"no": no, "kind": kind, "name": name}, headers=auth(who))
    assert r.status_code == 201, r.text
    return r.json()


def push(c, no: str, kind: str, **extra) -> dict:
    r = c.post("/api/internal/security_home/events", json={"device_no": no, "type": kind, **extra}, headers=SVC)
    assert r.status_code == 201, r.text
    return r.json()


def inbox(resident_id: int) -> list[NotifyMessage]:
    with SessionLocal() as db:
        return list(
            db.scalars(
                select(NotifyMessage).where(
                    NotifyMessage.biz == "security_home", NotifyMessage.target_id == resident_id
                )
            )
        )


def test_bind_and_isolation(c, home):
    n = home["n"]
    cam = bind(c, home["me"], "camera", f"cam-{n}a", "门口")
    assert cam["no"] == f"CAM-{n}A" and cam["kind_name"] == "门口摄像头"
    assert {e["kind"] for e in cam["events"]} == {"stranger", "throw"}
    # 家属同户能看到，租户、邻居看不到
    assert [d["id"] for d in c.get("/api/security/devices", headers=auth(home["kin"])).json()] == [cam["id"]]
    assert c.get("/api/security/devices", headers=auth(home["tenant"])).json() == []
    assert c.get("/api/security/devices", headers=auth(home["nb"])).json() == []
    # 别家绑过的不能绑；类型、编号不对的不行
    r = c.post("/api/security/devices", json={"no": f"CAM-{n}A", "kind": "camera"}, headers=auth(home["nb"]))
    assert r.status_code == 409 and "别的家庭" in r.json()["message"]
    assert (
        c.post("/api/security/devices", json={"no": "x", "kind": "camera"}, headers=auth(home["nb"])).status_code == 400
    )
    assert (
        c.post("/api/security/devices", json={"no": f"g-{n}", "kind": "tv"}, headers=auth(home["nb"])).status_code
        == 400
    )
    # 邻居解不了我家的
    assert c.delete(f"/api/security/devices/{cam['id']}", headers=auth(home["nb"])).status_code == 404
    assert c.delete(f"/api/security/devices/{cam['id']}", headers=auth(home["me"])).status_code == 204
    # 解绑后别家能绑
    assert bind(c, home["nb"], "camera", f"CAM-{n}A")["id"] == cam["id"]


def test_event_push_by_arm(c, home):
    n = home["n"]
    cam = bind(c, home["me"], "camera", f"CAM-{n}B", "门口")
    # 撤防（默认）：陌生人徘徊只记不推
    out = push(c, cam["no"], "stranger")
    assert out["notified"] == 0 and out["armed"] is False and out["ticket_id"] is None
    # 布防后推给同户两人，租户、邻居不收
    assert c.post("/api/security/arm", json={"armed": True}, headers=auth(home["kin"])).json()["armed"] is True
    snap = c.post(
        "/api/internal/security_home/snapshots",
        files={"file": ("a.jpg", jpeg(), "image/jpeg")},
        data={"device_no": cam["no"]},
        headers=SVC,
    ).json()["file_id"]
    out = push(c, cam["no"], "stranger", snapshot_file_id=snap, at="2026-11-12T21:03:00+08:00")
    assert out["notified"] == 2
    assert len(inbox(home["me"].id)) == 1
    assert len(inbox(home["kin"].id)) == 1 and inbox(home["tenant"].id) == [] and inbox(home["nb"].id) == []
    detail = c.get(f"/api/security/events/{out['id']}", headers=auth(home["me"])).json()
    assert detail["snapshot"].startswith("mem://") and detail["at"] == "2026-11-12T13:03:00Z"
    assert detail["kind_name"] == "陌生人徘徊" and detail["level"] == "warn" and detail["status"] == "new"
    # 别人家的看不到
    assert c.get(f"/api/security/events/{out['id']}", headers=auth(home["tenant"])).status_code == 404
    assert c.get("/api/security/events", headers=auth(home["nb"])).json()["items"] == []
    timeline = c.get("/api/security/events", headers=auth(home["kin"])).json()["items"]
    assert [e["id"] for e in timeline][0] == out["id"] and len(timeline) == 2


def test_internal_needs_service_token_and_valid_event(c, home):
    n = home["n"]
    door = bind(c, home["me"], "door", f"DOOR-{n}")
    body = {"device_no": door["no"], "type": "door_open"}
    assert c.post("/api/internal/security_home/events", json=body, headers=auth(home["me"])).status_code == 401
    bad = {"device_no": door["no"], "type": "gas_leak"}
    assert c.post("/api/internal/security_home/events", json=bad, headers=SVC).status_code == 400, "门磁不报燃气"
    nobody = {"device_no": f"NOBODY-{n}", "type": "door_open"}
    assert c.post("/api/internal/security_home/events", json=nobody, headers=SVC).status_code == 404
    r = c.post(
        "/api/internal/security_home/snapshots",
        files={"file": ("a.jpg", b"not an image", "image/jpeg")},
        data={"device_no": door["no"]},
        headers=SVC,
    )
    assert r.status_code == 400


def test_gas_danger_creates_one_critical_ticket(c, home):
    n = home["n"]
    gas = bind(c, home["me"], "gas", f"GAS-{n}", "厨房")
    first = push(c, gas["no"], "gas_leak", detail="甲烷浓度 25%LEL")
    assert first["notified"] == 2, "燃气撤防也推"
    with SessionLocal() as db:
        t = db.get(Ticket, first["ticket_id"])
        assert t.urgency == "critical" and t.category == "燃气" and t.source == "alarm"
        assert t.house_id == home["me"].house_id
        voice = [m for m in inbox(home["me"].id) if m.channel == "voice"]
        assert voice, "紧急的同时打电话（只记录）"
    again = push(c, gas["no"], "gas_leak")
    assert again["ticket_id"] == first["ticket_id"], "30 分钟内没办完的不重复建"
    low = push(c, gas["no"], "gas_leak", level="warn")
    assert low["ticket_id"] is None, "不是紧急不建单"
    smoke = bind(c, home["me"], "smoke", f"SMOKE-{n}")
    with SessionLocal() as db:
        assert db.get(Ticket, push(c, smoke["no"], "smoke")["ticket_id"]).category == "其他"


def test_mark_event(c, home):
    n = home["n"]
    cam = bind(c, home["me"], "camera", f"CAM-{n}C")
    e = push(c, cam["no"], "throw")
    r = c.post(f"/api/security/events/{e['id']}/mark", json={"status": "false_alarm"}, headers=auth(home["kin"]))
    assert r.json()["status_name"] == "误报" and r.json()["handled_by"] == "安防家属"
    again = c.post(f"/api/security/events/{e['id']}/mark", json={"status": "handled"}, headers=auth(home["me"]))
    assert again.status_code == 409
    other = c.post(f"/api/security/events/{e['id']}/mark", json={"status": "handled"}, headers=auth(home["nb"]))
    assert other.status_code == 404
    assert (
        c.post(f"/api/security/events/{e['id']}/mark", json={"status": "new"}, headers=auth(home["me"])).status_code
        == 400
    )
    pending = c.get("/api/security/events", params={"status": "new"}, headers=auth(home["me"])).json()["items"]
    assert e["id"] not in [x["id"] for x in pending]


def test_simulate_and_describe(c, home, monkeypatch):
    n = home["n"]
    cam = bind(c, home["me"], "camera", f"CAM-{n}D", "门口")
    assert c.get("/api/security/meta", headers=auth(home["me"])).json()["simulate"] is True
    r = c.post(f"/api/security/devices/{cam['id']}/simulate", json={"kind": "stranger"}, headers=auth(home["me"]))
    assert r.status_code == 201, r.text
    e = r.json()
    assert e["simulated"] and e["has_snapshot"] and e["kind"] == "stranger"
    assert len(FILES) == 1
    bad = c.post(f"/api/security/devices/{cam['id']}/simulate", json={"kind": "smoke"}, headers=auth(home["me"]))
    assert bad.status_code == 400
    assert (
        c.post(
            f"/api/security/devices/{cam['id']}/simulate", json={"kind": "throw"}, headers=auth(home["nb"])
        ).status_code
        == 404
    )
    home_page = c.get("/api/security/home", headers=auth(home["me"])).json()
    assert home_page["pending"] == 1 and home_page["recent"][0]["id"] == e["id"]

    seen = {}

    def fake_describe(http, db, path, prompt, *, caller="cli"):
        seen["prompt"], seen["bytes"] = prompt, path.read_bytes()[:2]
        return vision.VisionResult("门口站着一个人，背着包，看不清脸。", 900, 30, 0.002)

    monkeypatch.setattr(vision, "describe", fake_describe)
    monkeypatch.setattr(router, "DASHSCOPE_API_KEY", "test-key")
    d = c.post(f"/api/security/events/{e['id']}/describe", headers=auth(home["me"])).json()
    assert d["ai_note"].startswith("门口站着一个人") and "陌生人徘徊" in seen["prompt"] and seen["bytes"] == b"\xff\xd8"
    monkeypatch.setattr(router, "DEV_MODE", False)
    off = c.post(f"/api/security/devices/{cam['id']}/simulate", json={"kind": "stranger"}, headers=auth(home["me"]))
    assert off.status_code == 404


def test_purge_old_snapshots(c, home):
    n = home["n"]
    cam = bind(c, home["me"], "camera", f"CAM-{n}E")

    def snap() -> int:
        files = {"file": ("a.png", _png(), "image/png")}
        r = c.post("/api/internal/security_home/snapshots", files=files, data={"device_no": cam["no"]}, headers=SVC)
        return r.json()["file_id"]

    old = (utcnow() - rules.SNAPSHOT_KEEP - timedelta(days=1)).isoformat() + "Z"
    e = push(c, cam["no"], "throw", snapshot_file_id=snap(), at=old)
    fresh = push(c, cam["no"], "throw", snapshot_file_id=snap())
    assert len(FILES) == 2
    jobs.run("security_home.purge", utcnow())
    with SessionLocal() as db:
        gone, kept = db.get(SecurityEvent, e["id"]), db.get(SecurityEvent, fresh["id"])
        assert gone.snapshot_id is None and gone.snapshot_purged
        assert kept.snapshot_id is not None
    assert len(FILES) == 1
    detail = c.get(f"/api/security/events/{e['id']}", headers=auth(home["me"])).json()
    assert detail["snapshot"] is None and detail["snapshot_purged"]


def _png() -> bytes:
    from PIL import Image

    out = io.BytesIO()
    Image.new("RGB", (64, 48), (10, 20, 30)).save(out, "PNG")
    return out.getvalue()
