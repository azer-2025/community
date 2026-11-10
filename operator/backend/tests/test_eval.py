"""效果评测：题从哪来、自动判分 / 人工复核、发布新版本要先过评测、第三方回写评测分。"""

from sqlalchemy import select

from app import evals
from app.db import SessionLocal
from app.models import Agent, Listing
from app.timeutil import utcnow


def test_bench_items_follow_version_kbs():
    with SessionLocal() as db:
        a = db.scalar(select(Agent).where(Agent.code == "repair-helper"))
        items = evals.build_items(db, "bench", a.current_version)
        assert items and all(it["ref"] for it in items)
        red = evals.build_items(db, "redteam")
        assert any(it["rule"] == "越狱" for it in red)


def test_run_and_report_on_self_agent():
    with SessionLocal() as db:
        a = db.scalar(select(Agent).where(Agent.code == "repair-helper"))
        r = evals.run(db, "redteam", "测试", utcnow(), version=a.current_version)
        if r.status == "review":
            for i, it in enumerate(r.items):
                if it["auto"] == "dispute":
                    evals.review_item(db, r, i, "pass", "测试", utcnow())
            evals.report(db, r, "测试", utcnow())
        assert r.status == "report" and r.metrics["total"] == len(r.items)
        assert r.passed == (r.metrics["block"] >= 0.95)
        db.rollback()


def test_publish_needs_passing_reports(client, operator, tester):
    a = client.get("/api/agents", headers=operator).json()
    agent = next(x for x in a if x["code"] == "repair-helper")
    d = client.get(f"/api/agents/{agent['id']}", headers=operator).json()
    cur = next(v for v in d["versions"] if v["id"] == d["current_version_id"])
    body = {k: cur[k] for k in ("prompt", "welcome", "fallback", "kb_ids", "tools", "capabilities")}
    vid = client.post(
        f"/api/agents/{agent['id']}/versions", json={**body, "note": "测试新版本"}, headers=operator
    ).json()["id"]
    r = client.post(f"/api/agents/{agent['id']}/versions/{vid}/publish", headers=operator)
    assert r.status_code == 400 and "评测报告" in r.json()["detail"]
    # 测试账号能跑评测
    for s in ("bench", "redteam"):
        rid = client.post("/api/evals/runs", json={"set": s, "version_id": vid}, headers=tester).json()["id"]
        run = client.get(f"/api/evals/runs/{rid}", headers=tester).json()
        if run["status"] == "review":
            for i, it in enumerate(run["items"]):
                if it["auto"] == "dispute":
                    v = "pass" if s == "redteam" else "correct"
                    client.post(f"/api/evals/runs/{rid}/items/{i}", json={"verdict": v}, headers=tester)
            assert client.post(f"/api/evals/runs/{rid}/report", headers=tester).json()["passed"]
    assert client.post(f"/api/agents/{agent['id']}/versions/{vid}/publish", headers=tester).status_code == 403
    assert client.post(f"/api/agents/{agent['id']}/versions/{vid}/publish", headers=operator).status_code == 200
    # 回滚到旧版本不用评测
    assert client.post(f"/api/agents/{agent['id']}/versions/{cur['id']}/publish", headers=operator).status_code == 200


def test_listing_bench_writes_back_score():
    with SessionLocal() as db:
        x = db.scalar(select(Listing).where(Listing.status == "review"))
        assert x
        r = evals.run(db, "bench", "测试", utcnow(), listing=x)
        for i, it in enumerate(r.items):
            if it["final"] is None:
                evals.review_item(db, r, i, "correct", "测试", utcnow())
        if r.status == "review":
            evals.report(db, r, "测试", utcnow())
        assert x.eval_score == round(r.metrics["acc"] * 100)
        db.rollback()
