"""慢病管理（D-133）：分级、记录与提醒本人和授权家属、谁能看、趋势、拍血压计屏幕识别（看图模型换成假的、存储换成字典）、设备上报。"""

import json
from datetime import timedelta

import pytest
from community_fixtures import fake_storage, upload
from fastapi.testclient import TestClient
from health4_kit import auth, family
from sqlalchemy import select

from app.ai import vision
from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.chronic import ChronicFollowup, ChronicReading
from app.models.notify import NotifyMessage
from app.models.storage import StoredFile
from app.services import chronic as svc
from app.timeutil import cn_iso, cn_today, utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def fam(c):
    return family("慢病")


def told(biz_resident_id: int | None = None, phone: str = "") -> list[NotifyMessage]:
    with SessionLocal() as db:
        q = select(NotifyMessage).where(NotifyMessage.biz == "chronic")
        q = (
            q.where(NotifyMessage.target_id == biz_resident_id)
            if biz_resident_id
            else q.where(NotifyMessage.phone == phone)
        )
        return list(db.scalars(q))


# ---- 分级 ----


@pytest.mark.parametrize(
    ("reading", "level", "name"),
    [
        (svc.Reading("bp", 118, 76), "normal", ""),
        (svc.Reading("bp", 125, 70), "notice", "正常高值"),
        (svc.Reading("bp", 138, 92), "warn", "高血压 1 级"),
        (svc.Reading("bp", 165, 85), "warn", "高血压 2 级"),
        (svc.Reading("bp", 150, 112), "urgent", "高血压 3 级"),
        (svc.Reading("bp", 88, 58), "warn", "血压偏低"),
        (svc.Reading("bp", 118, 76, 135), "urgent", "心率过快"),  # 脉搏比血压重，取重的
        (svc.Reading("glucose", 2.8, context="fasting"), "urgent", "严重低血糖"),
        (svc.Reading("glucose", 3.5, context="after_meal"), "warn", "低血糖"),
        (svc.Reading("glucose", 5.6, context="fasting"), "normal", ""),
        (svc.Reading("glucose", 6.5, context="fasting"), "notice", "空腹血糖受损"),
        (svc.Reading("glucose", 7.0, context="fasting"), "warn", "空腹血糖偏高"),
        (svc.Reading("glucose", 9.0, context="after_meal"), "notice", "餐后血糖略高"),
        (svc.Reading("glucose", 9.0, context="random"), "normal", ""),
        (svc.Reading("glucose", 17.0, context="random"), "urgent", "血糖很高"),
        (svc.Reading("hr", 45), "warn", "心率偏慢"),
        (svc.Reading("hr", 100), "normal", ""),
        (svc.Reading("hr", 101), "notice", "心率略快"),
        (svc.Reading("weight", 80), "normal", ""),
    ],
)
def test_classify(reading, level, name):
    assert svc.classify(svc.check(reading)) == (level, name)


def test_check_rejects_typos(c, fam):
    me = auth(fam["elder"])
    cases = [
        ({"kind": "bp", "value": 300, "value2": 90}, "高压（收缩压）要在 50～260 之间，请核对一下"),
        ({"kind": "bp", "value": 120, "value2": 130}, "低压（舒张压）要比高压（收缩压）小，请核对一下"),
        ({"kind": "glucose", "value": 6.0}, "请选血糖是空腹、餐后 2 小时还是随机测的"),
        ({"kind": "weight", "value": 500}, "体重要在 20～200 之间，请核对一下"),
        ({"kind": "steps", "value": 5000}, "只能记血压、血糖、心率、体重"),
    ]
    for body, msg in cases:
        r = c.post("/api/chronic/readings", json=body, headers=me)
        assert (r.status_code, r.json()["detail"]) == (400, msg), body
    future = cn_iso(utcnow() + timedelta(hours=2))
    r = c.post("/api/chronic/readings", json={"kind": "hr", "value": 70, "measured_at": future}, headers=me)
    assert r.json()["detail"] == "测量时间不能是将来"


# ---- 记录、提醒、谁能看 ----


def test_add_alerts_self_and_authorized_family(c, fam):
    elder, daughter = fam["elder"], fam["daughter"]
    r = c.post(
        "/api/chronic/readings", json={"kind": "bp", "value": 128, "value2": 78, "pulse": 70}, headers=auth(elder)
    )
    assert r.status_code == 201 and r.json()["level"] == "notice" and r.json()["notified"] == 0
    assert not told(elder.id)
    # 异常：本人站内信 + 女儿（授权家属、绑定过）站内信和公众号 + 外甥（没绑定）短信
    r = c.post("/api/chronic/readings", json={"kind": "bp", "value": 162, "value2": 98}, headers=auth(elder)).json()
    assert r["level"] == "warn" and r["level_name"] == "高血压 2 级" and r["text"] == "162/98 mmHg"
    assert r["notified"] == 3
    assert [m.channel for m in told(elder.id)] == ["app"]
    assert sorted(m.channel for m in told(daughter.id)) == ["app", "wechat"]
    assert "仅供参考，不替代医生诊断" in told(elder.id)[0].body
    unbound = told(phone=fam["elder"].phone[:-2] + "99")
    assert [m.channel for m in unbound] == ["sms"]
    # 6 小时内同一项再异常：只提醒本人，不再打扰家属
    r = c.post("/api/chronic/readings", json={"kind": "bp", "value": 150, "value2": 95}, headers=auth(elder)).json()
    assert r["notified"] == 1 and len(told(daughter.id)) == 2
    # 危急的每次都告诉家属
    r = c.post("/api/chronic/readings", json={"kind": "bp", "value": 185, "value2": 112}, headers=auth(elder)).json()
    assert r["level"] == "urgent" and r["notified"] == 3 and "120" in r["advice"]
    # 同户的儿子不是登记的家属联系人，不收提醒，但能看
    assert not told(fam["son"].id)


def test_who_can_see(c, fam):
    elder = fam["elder"]
    for who in ("son", "daughter"):  # 同户成员、授权家属
        r = c.get("/api/chronic/overview", params={"resident_id": elder.id}, headers=auth(fam[who]))
        assert r.status_code == 200 and r.json()["person"]["name"] == elder.name
    for who in ("tenant", "neighbor"):  # 同一套房的租户组、别人
        r = c.get("/api/chronic/readings", params={"resident_id": elder.id}, headers=auth(fam[who]))
        assert (r.status_code, r.json()["detail"]) == (404, "没有这位居民")
    people = c.get("/api/chronic/people", headers=auth(fam["daughter"])).json()
    assert [(p["name"], p["kind"]) for p in people] == [(fam["daughter"].name, "me"), (elder.name, "authorized")]
    # 家属帮着记，记在老人名下；只有记的人能删
    r = c.post(
        "/api/chronic/readings",
        json={"resident_id": elder.id, "kind": "weight", "value": 61.25},
        headers=auth(fam["son"]),
    )
    rid = r.json()["id"]
    assert r.json()["value"] == 61.2 and r.json()["recorded_by"] == fam["son"].id
    assert c.get(f"/api/chronic/readings/{rid}", headers=auth(fam["tenant"])).status_code == 404
    assert c.delete(f"/api/chronic/readings/{rid}", headers=auth(elder)).status_code == 403
    assert c.delete(f"/api/chronic/readings/{rid}", headers=auth(fam["son"])).status_code == 204
    assert c.get("/api/chronic/overview").status_code == 401


def test_overview_and_trend(c, fam):
    me = fam["neighbor"]
    for back, (s, d) in enumerate([(120, 80), (142, 88), (130, 84)]):
        when = cn_iso(utcnow() - timedelta(days=back, hours=1))
        c.post(
            "/api/chronic/readings", json={"kind": "bp", "value": s, "value2": d, "measured_at": when}, headers=auth(me)
        )
    old = cn_iso(utcnow() - timedelta(days=12))
    c.post(
        "/api/chronic/readings", json={"kind": "bp", "value": 170, "value2": 100, "measured_at": old}, headers=auth(me)
    )
    t = c.get("/api/chronic/trend", params={"kind": "bp", "days": 7}, headers=auth(me)).json()
    assert [p["value"] for p in t["points"]] == [130, 142, 120]  # 旧的在前
    assert t["stats"]["count"] == 3 and t["stats"]["abnormal"] == 1
    assert t["stats"]["value"] == {"avg": 130.7, "max": 142, "min": 120}
    t30 = c.get("/api/chronic/trend", params={"kind": "bp", "days": 30}, headers=auth(me)).json()
    assert t30["stats"]["count"] == 4 and t30["stats"]["value"]["max"] == 170
    r = c.get("/api/chronic/trend", params={"kind": "bp", "days": 14}, headers=auth(me))
    assert r.status_code == 400
    o = c.get("/api/chronic/overview", headers=auth(me)).json()
    assert o["latest"]["bp"]["value"] == 120 and o["person"]["me"]
    assert [a["level_name"] for a in o["alerts"]] == ["高血压 1 级"]
    assert "不替代医生诊断" in o["disclaimer"]


def test_followups(c, fam):
    elder = fam["elder"]
    with SessionLocal() as db:
        row = ChronicFollowup(
            resident_id=elder.id,
            doctor="陈医生",
            way="visit",
            visited_on=cn_today() - timedelta(days=3),
            findings="血压控制尚可",
            advice="继续吃药",
            next_on=cn_today() + timedelta(days=27),
        )
        db.add(row)
        db.commit()
        fid = row.id
    rows = c.get("/api/chronic/followups", params={"resident_id": elder.id}, headers=auth(fam["daughter"])).json()
    assert [(f["doctor"], f["way_name"]) for f in rows] == [("陈医生", "上门")]
    detail = c.get(f"/api/chronic/followups/{fid}", headers=auth(elder)).json()
    assert detail["advice"] == "继续吃药"
    assert c.get(f"/api/chronic/followups/{fid}", headers=auth(fam["neighbor"])).status_code == 404
    o = c.get("/api/chronic/overview", headers=auth(elder)).json()
    assert o["next_followup"]["id"] == fid


# ---- 拍血压计屏幕 ----


def test_scan_screen(c, fam, monkeypatch):
    fake_storage(monkeypatch)
    me = fam["son"]
    seen = {}

    def fake_describe(http, db, image, prompt, *, caller):
        seen["caller"], seen["prompt"] = caller, prompt
        reply = {"readable": True, "device": "bp", "systolic": 136, "diastolic": 86, "pulse": 74, "glucose": None}
        return vision.VisionResult("```json\n" + json.dumps(reply) + "\n```", 10, 5, 0.001)

    monkeypatch.setattr(vision, "describe", fake_describe)
    fid = upload(c, "/api/chronic/uploads", auth(me))
    r = c.post("/api/chronic/scan", json={"file_ids": [fid]}, headers=auth(me))
    assert r.status_code == 200, r.text
    got = r.json()
    assert (got["readable"], got["device"], got["systolic"], got["diastolic"], got["pulse"]) == (
        True,
        "bp",
        136,
        86,
        74,
    )
    assert got["label"] == "AI 识别" and seen["caller"] == "chronic-scan" and seen["prompt"] == svc.SCAN_PROMPT
    with SessionLocal() as db:
        assert db.get(StoredFile, fid) is None  # 照片认完就删
        assert not db.scalar(select(ChronicReading).where(ChronicReading.source == "photo"))  # 识别不存记录
    # 别人的上传用不了；两张不收
    other = upload(c, "/api/chronic/uploads", auth(fam["elder"]))
    assert c.post("/api/chronic/scan", json={"file_ids": [other]}, headers=auth(me)).status_code == 404
    a, b = upload(c, "/api/chronic/uploads", auth(me)), upload(c, "/api/chronic/uploads", auth(me))
    assert c.post("/api/chronic/scan", json={"file_ids": [a, b]}, headers=auth(me)).status_code == 400


def test_parse_scan():
    assert svc.parse_scan('{"readable": true, "device": "glucose", "glucose": "6.8"}').glucose == 6.8
    assert not svc.parse_scan('{"readable": true, "device": "bp", "systolic": 130}').readable  # 缺低压
    assert not svc.parse_scan('{"readable": true, "device": "tv"}').readable


# ---- 设备 ----


def test_device_push(c, fam):
    me = fam["tenant"]
    r = c.post("/api/chronic/devices", json={"kind": "bp", "sn": "yx-bp-001"}, headers=auth(me))
    assert r.status_code == 201 and r.json()["sn"] == "YX-BP-001" and r.json()["name"] == "血压计"
    dup = c.post("/api/chronic/devices", json={"kind": "bp", "sn": "YX-BP-001"}, headers=auth(fam["neighbor"]))
    assert dup.status_code == 409
    body = {"sn": "YX-BP-001", "kind": "bp", "systolic": 145, "diastolic": 92, "pulse": 80}
    assert c.post("/api/internal/chronic/readings", json=body).status_code == 401  # 没有服务令牌
    assert c.post("/api/internal/chronic/readings", json=body, headers=auth(me)).status_code == 401  # 居民令牌也不行
    service = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
    r = c.post("/api/internal/chronic/readings", json=body, headers=service)
    assert r.status_code == 201 and r.json()["resident_id"] == me.id and r.json()["level"] == "warn"
    rows = c.get("/api/chronic/readings", headers=auth(me)).json()
    assert {(x["kind"], x["source"]) for x in rows} == {("bp", "device"), ("hr", "device")}
    assert c.get("/api/chronic/devices", headers=auth(me)).json()[0]["last_seen_at"]
    unknown = c.post("/api/internal/chronic/readings", json={**body, "sn": "NOPE"}, headers=service)
    assert unknown.status_code == 404
    dev = c.get("/api/chronic/devices", headers=auth(me)).json()[0]["id"]
    assert c.delete(f"/api/chronic/devices/{dev}", headers=auth(fam["neighbor"])).status_code == 404
    assert c.delete(f"/api/chronic/devices/{dev}", headers=auth(me)).status_code == 204
