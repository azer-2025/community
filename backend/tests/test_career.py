"""社区招聘（D-136、D-148）：简历保存与拍照取字、AI 优化与采用、社区发布的岗位（四类来源、筛选）与投递、
社区工作人员发布 / 下架 / 推进投递、求职意向登记与社区推荐、模拟面试逐题点评和总评、语音转文字；别人的看不到。
模型、文字识别、语音识别都换成假的。"""

import pytest
from g6_kit import FakeModel, auth, new_resident
from points_kit import ConfirmingClient as TestClient
from sqlalchemy import select

from app import config
from app.ai import asr, vision
from app.ai.vision import VisionResult
from app.db import SessionLocal
from app.main import app
from app.models.career import CareerApplication, CareerJob
from app.models.enterprise import Enterprise
from app.models.staff import Staff
from app.routers import career as router
from app.rules import career as rules
from app.security import create_token, hash_password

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
            publisher=ent.name,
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


def local_job(kind: str = "family", work_type: str = "gig") -> int:
    """社区、商户、居民家里的岗位：不挂企业。"""
    n = next(_n)
    with SessionLocal() as db:
        job = CareerJob(
            publisher_kind=kind,
            publisher=f"{n} 栋测试家",
            title=f"钟点工{n}",
            category="家政护理",
            work_type=work_type,
            salary_min=35,
            salary_unit="时",
            place=f"{n} 栋",
            distance="小区里",
            schedule="每周三次",
            verified=True,
            verifier="社区招聘专员",
        )
        db.add(job)
        db.commit()
        return job.id


def staff(role: str = "manager") -> dict:
    with SessionLocal() as db:
        s = db.scalar(select(Staff).where(Staff.username == f"career-{role}"))
        if s is None:
            s = Staff(
                username=f"career-{role}", name=f"招聘专员{role}", role=role, password_hash=hash_password("x" * 10)
            )
            db.add(s)
            db.commit()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}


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
    assert detail["publisher"]["kind"] == "enterprise" and detail["contact"] == rules.CONTACT_TEXT
    assert detail["resume_required"] is True and detail["is_new"] is True
    assert c.get(f"/api/career/jobs/{gone}", headers=h).status_code == 404
    assert c.post(f"/api/career/jobs/{job_id}/apply", json={}, headers=h).status_code == 400  # 全职没简历
    c.put("/api/career/resume", json={"content": "我的简历"}, headers=h)
    a = c.post(f"/api/career/jobs/{job_id}/apply", json={"note": "可以马上到岗"}, headers=h).json()
    assert a["status_name"] == "已投递" and [s["status"] for s in a["steps"]] == ["submitted"]
    assert a["job"]["publisher"].startswith("求职测试企业")
    assert c.post(f"/api/career/jobs/{job_id}/apply", json={}, headers=h).status_code == 409
    assert c.post(f"/api/career/jobs/{closed}/apply", json={}, headers=h).status_code == 404  # 下架的看不到
    c.put("/api/career/resume", json={"content": "改过的简历"}, headers=h)
    with SessionLocal() as db:  # 投递时的简历原样留着
        assert db.scalar(select(CareerApplication.resume).where(CareerApplication.id == a["id"])) == "我的简历"
    assert [x["id"] for x in c.get("/api/career/applications", headers=h).json()["items"]] == [a["id"]]
    assert c.get(f"/api/career/jobs/{job_id}", headers=h).json()["applied"]["id"] == a["id"]
    other = auth(new_resident("求职"))
    assert c.get("/api/career/applications", headers=other).json()["items"] == []


def test_local_jobs_filter_and_apply_without_resume(c):
    """社区、商户、居民家里的岗位不挂企业；按来源、用工类型筛；零工没简历留句话也能报名。"""
    h = auth(new_resident("求职"))
    gig, full = local_job("family", "gig"), local_job("community", "full")
    got = c.get("/api/career/jobs?kind=family", headers=h).json()
    ids = [j["id"] for j in got["items"]]
    assert gig in ids and full not in ids
    assert got["kinds"]["community"] >= 1 and got["kinds"]["family"] >= 1  # 来源数不受来源筛选影响
    assert all(j["publisher"]["kind"] == "family" for j in got["items"])
    ids = [j["id"] for j in c.get("/api/career/jobs?work_type=full", headers=h).json()["items"]]
    assert full in ids and gig not in ids
    one = c.get(f"/api/career/jobs/{gig}", headers=h).json()
    assert one["salary"] == "35 元/时" and one["work_type_name"] == "临时零工" and one["verified"] is True
    assert one["resume_required"] is False and one["distance"] == "小区里"
    assert c.post(f"/api/career/jobs/{gig}/apply", json={}, headers=h).status_code == 400  # 什么都没留
    a = c.post(f"/api/career/jobs/{gig}/apply", json={"note": "住 2 栋，下午有空"}, headers=h).json()
    assert a["status"] == "submitted" and a["job"]["work_type_name"] == "临时零工"
    assert c.post(f"/api/career/jobs/{full}/apply", json={"note": "想做"}, headers=h).status_code == 400  # 全职要简历


def test_staff_publish_close_and_push_status(c):
    """社区工作人员发布岗位（直接标社区核实）、推进投递、下架；居民看不到后台接口，别的角色也不行。"""
    me = new_resident("求职")
    h, s = auth(me), staff()
    body = {
        "publisher_kind": "shop",
        "publisher": "测试面包店",
        "title": "店员",
        "category": "餐饮零售",
        "work_type": "part",
        "salary_min": 22,
        "salary_max": 25,
        "salary_unit": "时",
        "place": "澍里商业街",
        "distance": "步行 5 分钟",
        "schedule": "每天 17:00-21:00",
    }
    assert c.post("/api/career/staff/jobs", json=body, headers=h).status_code == 401
    assert c.post("/api/career/staff/jobs", json=body, headers=staff("duty")).status_code == 403
    assert c.post("/api/career/staff/jobs", json=body | {"work_type": "x"}, headers=s).status_code == 400
    assert c.post("/api/career/staff/jobs", json=body | {"publisher_kind": "enterprise"}, headers=s).status_code == 400
    j = c.post("/api/career/staff/jobs", json=body, headers=s).json()
    assert j["verified"] is True and j["verifier"] == "招聘专员manager" and j["salary"] == "22-25 元/时"
    assert j["id"] in [x["id"] for x in c.get("/api/career/staff/jobs", headers=s).json()["items"]]

    a = c.post(f"/api/career/jobs/{j['id']}/apply", json={"note": "晚上有空"}, headers=h).json()
    url = f"/api/career/staff/applications/{a['id']}/status"
    assert c.post(url, json={"status": "hired"}, headers=s).status_code == 400  # 不能跳步
    c.post(url, json={"status": "forwarded", "note": "已转给店长"}, headers=s)
    got = c.post(url, json={"status": "invited", "note": "明天 10 点去店里"}, headers=s).json()
    assert got["status_name"] == "约面试" and got["next"] == ["hired", "rejected"]
    mine = c.get("/api/career/applications", headers=h).json()["items"][0]
    assert [x["status"] for x in mine["steps"]] == ["submitted", "forwarded", "invited"]
    assert mine["steps"][-1]["note"] == "明天 10 点去店里" and "resume" not in mine
    assert c.post(url, json={"status": "hired"}, headers=s).json()["next"] == []
    assert c.post(url, json={"status": "rejected"}, headers=s).status_code == 400  # 录用了就到头了
    assert any(
        x["id"] == a["id"] for x in c.get("/api/career/staff/applications?status=hired", headers=s).json()["items"]
    )

    c.post(f"/api/career/staff/jobs/{j['id']}/close", headers=s)
    assert c.get(f"/api/career/jobs/{j['id']}", headers=h).status_code == 404
    assert c.get("/api/career/applications", headers=h).json()["items"][0]["status"] == "hired"  # 投递照常
    c.post(f"/api/career/staff/jobs/{j['id']}/open", headers=s)
    assert c.get(f"/api/career/jobs/{j['id']}", headers=h).status_code == 200


def test_intent_register_push_and_close(c):
    me = new_resident("求职")
    h, s = auth(me), staff("grid")
    assert c.get("/api/career/intent", headers=h).json() == {"registered": False}
    assert c.post("/api/career/intent/close", headers=h).status_code == 404
    assert c.put("/api/career/intent", json={"wish": " "}, headers=h).status_code == 400
    assert c.put("/api/career/intent", json={"wish": "保洁", "times": ["半夜"]}, headers=h).status_code == 400
    body = {"wish": "半天班保洁", "work_types": ["part", "gig"], "times": ["工作日白天"], "reach": "小区里"}
    it = c.put("/api/career/intent", json=body, headers=h).json()
    assert it["registered"] and it["active"] and it["wish"] == "半天班保洁" and it["pushed"] == []
    listed = [x for x in c.get("/api/career/staff/intents", headers=s).json()["items"] if x["id"] == it["id"]]
    assert listed and listed[0]["resident"]["id"] == me.id
    job_id = local_job("community", "part")
    push = f"/api/career/staff/intents/{it['id']}/push"
    assert c.post(push, json={"job_id": job_id, "note": "离您家近"}, headers=s).json()["pushed"] == 1
    assert c.post(push, json={"job_id": job_id}, headers=s).status_code == 409
    got = c.get("/api/career/intent", headers=h).json()
    assert got["pushed"][0]["job"]["id"] == job_id and got["pushed"][0]["note"] == "离您家近"
    other = auth(new_resident("求职"))
    assert c.get("/api/career/intent", headers=other).json() == {"registered": False}
    assert c.post("/api/career/intent/close", headers=h).json()["active"] is False
    assert c.post(push, json={"job_id": job_id}, headers=s).status_code == 404  # 不找了就不推荐
    assert c.put("/api/career/intent", json=body, headers=h).json()["active"] is True  # 改一改重新登记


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
