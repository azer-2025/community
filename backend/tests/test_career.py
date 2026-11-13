"""求职（D-136）：简历保存与拍照取字、AI 优化与采用、岗位列表与投递、模拟面试逐题点评和总评、语音转文字；别人的看不到。
模型、文字识别、语音识别都换成假的。"""

import pytest
from fastapi.testclient import TestClient
from g6_kit import FakeModel, auth, new_resident
from sqlalchemy import select

from app import config
from app.ai import asr, vision
from app.ai.vision import VisionResult
from app.db import SessionLocal
from app.main import app
from app.models.career import CareerApplication, CareerJob
from app.models.enterprise import Enterprise
from app.routers import career as router
from app.rules import career as rules

QUESTIONS = [f"第{i}题，说说你的经历？" for i in range(1, rules.INTERVIEW_QUESTIONS + 1)]


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel(
        [
            (
                "招聘顾问",
                {
                    "score": 6,
                    "summary": "经历真实但写得太简单",
                    "suggestions": [{"title": "写具体", "detail": "写清管了几个人"}],
                    "rewritten": "求职意向：行政文员\n【补充：打字速度】",
                },
            ),
            ("道面试题", {"questions": QUESTIONS}),
            ("模拟面试结束了", {"score": 7, "comment": "整体不错", "strengths": ["有条理"], "improve": ["多举例"]}),
            ("正在模拟面试", {"score": 8, "comment": "回答清楚", "better": "再举个例子"}),
        ]
    )
    monkeypatch.setattr(router, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(config, "DASHSCOPE_API_KEY", "test-key")
    return fake


@pytest.fixture
def c(model):
    with TestClient(app) as client_:
        yield client_


_n = iter(range(1, 1000))


def new_job(open_: bool = True, active: bool = True) -> int:
    n = next(_n)
    with SessionLocal() as db:
        ent = Enterprise(name=f"求职测试企业{n}", credit_code=f"91420105TESTJOB{n:03d}", active=active)
        db.add(ent)
        db.flush()
        job = CareerJob(
            enterprise_id=ent.id,
            title=f"前台{n}",
            category="行政文员",
            salary_min=4000,
            salary_max=5500,
            description="接待访客",
            requirements="有耐心",
            open=open_,
        )
        db.add(job)
        db.commit()
        return job.id


def test_resume_review_and_adopt(c, model, monkeypatch):
    me = new_resident("求职")
    h = auth(me)
    assert c.post("/api/career/resume/review", json={}, headers=h).status_code == 400  # 没简历
    monkeypatch.setattr(
        vision, "ocr", lambda http, db, path, caller="cli": VisionResult("姓名：王某\n超市收银五年", 1, 1, 0)
    )
    got = c.post("/api/career/resume/ocr", files={"photo": ("r.jpg", b"jpeg", "image/jpeg")}, headers=h).json()
    assert "超市收银" in got["text"]
    assert c.get("/api/career/resume", headers=h).json()["content"] == ""  # 识别不直接存
    c.put("/api/career/resume", json={"content": got["text"]}, headers=h)
    rv = c.post("/api/career/resume/review", json={"target": "行政文员"}, headers=h).json()
    assert rv["score"] == 6 and rv["suggestions"][0]["title"] == "写具体" and rv["label"] == "AI 生成"
    assert "行政文员" in model.calls[-1][0]["content"] and "超市收银" in model.calls[-1][1]["content"]
    c.post(f"/api/career/reviews/{rv['id']}/adopt", headers=h)
    assert c.get("/api/career/resume", headers=h).json()["content"].startswith("求职意向：行政文员")
    assert c.get("/api/career/reviews", headers=h).json()["items"][0]["adopted"] is True
    assert c.put("/api/career/resume", json={"content": "字" * (rules.RESUME_MAX + 1)}, headers=h).status_code == 400


def test_jobs_and_apply(c):
    me = new_resident("求职")
    h = auth(me)
    job_id, closed, gone = new_job(), new_job(open_=False), new_job(active=False)
    ids = [j["id"] for j in c.get("/api/career/jobs", headers=h).json()["items"]]
    assert job_id in ids and closed not in ids and gone not in ids
    detail = c.get(f"/api/career/jobs/{job_id}", headers=h).json()
    assert detail["salary"] == "4-5.5K" and detail["description"] == "接待访客" and detail["applied"] is None
    assert c.get(f"/api/career/jobs/{gone}", headers=h).status_code == 404
    assert c.post(f"/api/career/jobs/{job_id}/apply", json={}, headers=h).status_code == 400  # 没简历
    c.put("/api/career/resume", json={"content": "我的简历"}, headers=h)
    a = c.post(f"/api/career/jobs/{job_id}/apply", json={"note": "可以马上到岗"}, headers=h).json()
    assert a["status_name"] == "已投递"
    assert c.post(f"/api/career/jobs/{job_id}/apply", json={}, headers=h).status_code == 409
    assert c.post(f"/api/career/jobs/{closed}/apply", json={}, headers=h).status_code == 400
    c.put("/api/career/resume", json={"content": "改过的简历"}, headers=h)
    with SessionLocal() as db:  # 投递时的简历原样留着
        assert db.scalar(select(CareerApplication.resume).where(CareerApplication.id == a["id"])) == "我的简历"
    assert [x["id"] for x in c.get("/api/career/applications", headers=h).json()["items"]] == [a["id"]]
    assert c.get(f"/api/career/jobs/{job_id}", headers=h).json()["applied"]["id"] == a["id"]
    other = auth(new_resident("求职"))
    assert c.get("/api/career/applications", headers=other).json()["items"] == []


def test_interview(c, model, monkeypatch):
    me = new_resident("求职")
    h = auth(me)
    job_id = new_job()
    iv = c.post("/api/career/interviews", json={"job_id": job_id}, headers=h).json()
    assert iv["total"] == rules.INTERVIEW_QUESTIONS and len(iv["turns"]) == 1  # 没答到的题不给看
    assert "接待访客" in model.calls[-1][0]["content"]
    monkeypatch.setattr(
        asr, "transcribe", lambda http, db, path, caller="cli", **kw: asr.Transcript("我做过五年收银", [], 3, 0)
    )
    said = c.post(
        f"/api/career/interviews/{iv['id']}/voice", files={"audio": ("a.webm", b"x", "audio/webm")}, headers=h
    )
    assert said.json()["text"] == "我做过五年收银"
    for k in range(rules.INTERVIEW_QUESTIONS):
        iv = c.post(
            f"/api/career/interviews/{iv['id']}/answer", json={"answer": f"回答{k}", "voice": k == 0}, headers=h
        ).json()
        assert iv["turns"][k]["score"] == 8 and iv["turns"][k]["comment"] == "回答清楚"
    assert iv["finished"] and iv["score"] == 7 and iv["summary"]["improve"] == ["多举例"]
    assert iv["turns"][0]["voice"] is True
    assert c.post(f"/api/career/interviews/{iv['id']}/answer", json={"answer": "再答"}, headers=h).status_code == 400
    other = auth(new_resident("求职"))
    assert c.get(f"/api/career/interviews/{iv['id']}", headers=other).status_code == 404
    assert c.post(f"/api/career/interviews/{iv['id']}/answer", json={"answer": "x"}, headers=other).status_code == 404
    assert c.get(f"/api/career/reviews/{iv['id']}", headers=other).status_code == 404
    # 不选岗位也能自己写
    free = c.post("/api/career/interviews", json={"title": "超市店长"}, headers=h).json()
    assert free["title"] == "超市店长" and free["job_id"] is None
    assert c.post("/api/career/interviews", json={}, headers=h).status_code == 400


def test_bad_model_reply(c, model):
    me = new_resident("求职")
    model.rules = [("道面试题", {"questions": ["只有一题"]})]
    assert c.post("/api/career/interviews", json={"title": "前台"}, headers=auth(me)).status_code == 502
