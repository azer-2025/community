"""康复训练（D-133）：方案库、选方案、打卡校验、疼痛停练提示、完成率与日历、给康复师看的摘要和只读链接、只看自己的。"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from health4_kit import auth, family

from app.db import SessionLocal
from app.main import app
from app.models.rehab import RehabPlan, RehabSession, RehabShare
from app.rules import rehab as rules
from app.services import rehab as svc
from app.timeutil import cn_today, utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def fam(c):
    return family("康复")


def full(key: str) -> list[dict]:
    return [{"key": e["key"], "sets": e["sets"]} for e in rules.PROGRAMS[key]["exercises"]]


def test_programs(c, fam):
    me = auth(fam["elder"])
    lib = c.get("/api/rehab/programs", headers=me).json()
    assert [p["key"] for p in lib["programs"]] == list(rules.PROGRAMS) and "不替代医生诊断" in lib["disclaimer"]
    knee = c.get("/api/rehab/programs/knee", headers=me).json()
    assert knee["exercises"][0]["name"] == "踝泵" and knee["exercises"][0]["pose_name"] == "躺着"
    assert c.get("/api/rehab/programs/nope", headers=me).status_code == 404
    assert c.get("/api/rehab/programs").status_code == 401


def test_plan_and_sessions(c, fam):
    me = auth(fam["elder"])
    assert c.get("/api/rehab/plan", headers=me).json()["plan"] is None
    r = c.post("/api/rehab/sessions", json={"exercises": full("knee"), "pain": 2}, headers=me)
    assert (r.status_code, r.json()["detail"]) == (404, "还没选康复方案，先选一个再开始练")
    assert c.post("/api/rehab/plan", json={"program": "nope"}, headers=me).status_code == 404
    plan = c.post("/api/rehab/plan", json={"program": "knee", "note": "右膝置换术后 2 周"}, headers=me).json()
    assert plan["program"]["key"] == "knee" and plan["start_date"] == cn_today().isoformat()
    bad = [
        ({"exercises": [{"key": "bridge", "sets": 1}], "pain": 2}, "动作和方案对不上，请刷新再试"),
        ({"exercises": [{"key": "ankle_pump", "sets": 4}], "pain": 2}, "「踝泵」做 1～3 组"),
        ({"exercises": [{"key": "ankle_pump", "sets": 1}], "pain": 11}, "疼痛评分在 0～10 分之间"),
        ({"exercises": [], "pain": 2}, "至少做一个动作再打卡"),
    ]
    for body, msg in bad:
        r = c.post("/api/rehab/sessions", json=body, headers=me)
        assert (r.status_code, r.json()["detail"]) == (400, msg), body
    # 只做了一部分：练了，但没练全
    r = c.post("/api/rehab/sessions", json={"exercises": [{"key": "ankle_pump", "sets": 3}], "pain": 3}, headers=me)
    got = r.json()
    assert r.status_code == 201 and not got["session"]["complete"] and not got["stop"] and got["pain_text"] == "轻微疼"
    assert got["session"]["exercises"][0]["name"] == "踝泵"
    # 都做满：练全了；疼到 7 分提示停练
    r = c.post(
        "/api/rehab/sessions", json={"exercises": full("knee"), "pain": 7, "seconds": 900, "note": "有点肿"}, headers=me
    ).json()
    assert r["session"]["complete"] and r["stop"] and r["pain_text"] == "很疼"
    p = c.get("/api/rehab/plan", headers=me).json()
    pr = p["progress"]
    assert pr["done_today"] and pr["done_days"] == 1 and pr["sessions"] == 2 and pr["rate"] == 100 and pr["pain_stop"]
    assert pr["calendar"][-1] == {
        "date": cn_today().isoformat(),
        "before_start": False,
        "done": True,
        "complete": True,
        "pain": 7,
    }
    assert pr["calendar"][0]["before_start"] and len(pr["calendar"]) == rules.CALENDAR_DAYS
    assert [s["pain"] for s in p["recent"]] == [7, 3]  # 新的在前
    # 别人看不到我的方案
    assert c.get("/api/rehab/plan", headers=auth(fam["son"])).json()["plan"] is None


def test_rate_and_streak(fam):
    """完成率按每周几天折算：腰背方案每周 5 天，开始 14 天应练 10 天；连续天数今天没练不算断。"""
    with SessionLocal() as db:
        me = fam["daughter"]
        plan = RehabPlan(resident_id=me.id, program="back", start_date=cn_today() - timedelta(days=13))
        db.add(plan)
        db.flush()
        for back in (1, 2, 3, 6, 8):
            db.add(
                RehabSession(
                    plan_id=plan.id, resident_id=me.id, day=cn_today() - timedelta(days=back), exercises=[], pain=2
                )
            )
        db.commit()
        pr = svc.progress(db, plan)
    assert (pr["expected_days"], pr["done_days"], pr["rate"], pr["streak"]) == (10, 5, 50, 3)
    assert not pr["done_today"] and pr["day_no"] == 14


def test_share(c, fam):
    me = auth(fam["tenant"])
    assert c.post("/api/rehab/share", headers=me).status_code == 404  # 还没方案
    c.post("/api/rehab/plan", json={"program": "shoulder", "note": "右肩抬不起来半年"}, headers=me)
    c.post("/api/rehab/sessions", json={"exercises": full("shoulder"), "pain": 4, "note": "能摸到耳朵了"}, headers=me)
    r = c.post("/api/rehab/share", headers=me)
    assert r.status_code == 201
    s = r.json()
    assert s["link"].startswith("/api/rehab/share/") and s["days"] == rules.SHARE_DAYS
    assert "肩周炎松动" in s["summary"] and "完成率：100%" in s["summary"] and "能摸到耳朵了" in s["summary"]
    assert "钟摆运动（3组×20次）：1 次" in s["summary"] and "右肩抬不起来半年" in s["summary"]
    page = c.get(s["link"])  # 康复师不用登录
    assert page.status_code == 200 and "肩周炎松动" in page.text and "不替代医生诊断" in page.text
    assert [x["id"] for x in c.get("/api/rehab/shares", headers=me).json()] == [s["id"]]
    assert c.delete(f"/api/rehab/shares/{s['id']}", headers=auth(fam["neighbor"])).status_code == 404
    assert c.delete(f"/api/rehab/shares/{s['id']}", headers=me).status_code == 204
    assert c.get(s["link"]).status_code == 404  # 收回后打不开
    # 过期的也打不开
    s2 = c.post("/api/rehab/share", headers=me).json()
    with SessionLocal() as db:
        row = db.get(RehabShare, s2["id"])
        row.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
    assert c.get(s2["link"]).status_code == 404
    assert c.get("/api/rehab/share/not-a-token").status_code == 404


def test_switch_and_stop(c, fam):
    me = auth(fam["neighbor"])
    first = c.post("/api/rehab/plan", json={"program": "back"}, headers=me).json()
    second = c.post("/api/rehab/plan", json={"program": "stroke_arm"}, headers=me).json()
    assert second["id"] != first["id"]
    assert c.get("/api/rehab/plan", headers=me).json()["plan"]["program"]["key"] == "stroke_arm"
    assert c.post("/api/rehab/plan/stop", headers=me).status_code == 204
    assert c.get("/api/rehab/plan", headers=me).json()["plan"] is None
    with SessionLocal() as db:
        assert db.get(RehabPlan, first["id"]).stopped_at is not None
