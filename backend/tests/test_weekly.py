"""学情周报（D-135）：汇总成长伙伴、口语、作文、绘本一周的数据，模型写点评和建议，推荐托管与兴趣班，同一周重新生成覆盖，
历史周报；只有档案里的家长能看。"""

from datetime import timedelta

import pytest
from kids_kit import DAY, FakeModel, auth, daytime, keys, make_people, new_child  # noqa: F401
from points_kit import ConfirmingClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.essay import EssayReview
from app.models.speaking import SpeakingPractice, SpeakingScene, SpeakingTurn
from app.models.study import ChildProfile, StudyQuestion, StudyUsage
from app.models.weekly import WeeklyOrg
from app.routers import weekly as router
from app.rules import kids_learning as rules
from app.services import weekly
from app.timeutil import cn_date


@pytest.fixture
def c():
    with ConfirmingClient(app) as client:
        yield client


@pytest.fixture
def people():
    return make_people("周报")


@pytest.fixture
def model(monkeypatch, keys):  # noqa: F811
    state = {
        "out": {
            "comment": "这周学得很认真，口语还要多练。",
            "advice": ["每天读绘本", "练点餐英语", "聊聊作文素材", "多余的"],
        }
    }
    fake = FakeModel({"学情点评": lambda m: state["out"]})
    fake.state = state
    monkeypatch.setattr(router, "_complete", fake)
    return fake


def fill_week(child_id: int) -> None:
    """这周：用了 40 分钟、问了 2 道题（讲会 1 道）、口语练 1 次 60 分、作文 1 篇 70 分。"""
    with SessionLocal() as db:
        db.add(StudyUsage(child_id=child_id, day=cn_date(DAY), seconds=40 * 60))
        db.add(StudyQuestion(child_id=child_id, question="1+1", subject="数学", knowledge="加法", created_at=DAY))
        db.add(
            StudyQuestion(
                child_id=child_id, question="2+2", subject="数学", knowledge="加法", solved=True, created_at=DAY
            )
        )
        scene = db.scalars(select(SpeakingScene)).first()
        p = SpeakingPractice(
            child_id=child_id, scene_id=scene.id, level="三年级", status="done", score=60, created_at=DAY
        )
        p.turns.append(
            SpeakingTurn(
                role="child", text="a orange", errors=[{"wrong": "a", "right": "an orange", "why": ""}], score=60
            )
        )
        db.add(p)
        db.add(
            EssayReview(
                child_id=child_id,
                grade="三年级",
                title="秋天",
                text="x" * 60,
                status="done",
                score=70,
                band="三类文",
                created_at=DAY,
            )
        )
        db.commit()


def test_make_report(c, people, model):  # noqa: F811
    parent = people["parent"]
    child_id = new_child(c, parent)
    fill_week(child_id)
    home = c.get("/api/weekly/home", headers=auth(parent)).json()
    assert child_id in [x["id"] for x in home["children"]]
    page = c.get(f"/api/weekly/children/{child_id}", headers=auth(parent)).json()
    this_week = page["weeks"][0]["week_start"]
    assert len(page["weeks"]) == 4 and not page["weeks"][0]["done"]

    r = c.post(f"/api/weekly/children/{child_id}/reports", json={"week_start": this_week}, headers=auth(parent))
    assert r.status_code == 200, r.text
    rep = r.json()
    d = rep["data"]
    assert d["total_minutes"] == 40
    assert d["study"]["questions"] == 2 and d["study"]["solved"] == 1 and d["study"]["weak"] == ["加法"]
    assert d["speaking"]["practices"] == 1 and d["speaking"]["avg"] == 60 and d["speaking"]["fix"] == ["an orange"]
    assert d["essay"]["count"] == 1 and d["essay"]["avg"] == 70
    assert "英语口语" in d["weak"] and "作文" in d["weak"]
    assert rep["comment"].startswith("这周") and len(rep["advice"]) == rules.ADVICE_COUNT
    assert 1 <= len(rep["orgs"]) <= rules.ORGS_MAX
    assert any(o["kind"] == "托管" for o in rep["orgs"])
    assert any("英语" in o["tags"] or "作文" in o["tags"] for o in rep["orgs"])
    assert rep["ai_label"] == "AI 生成"
    assert '"total_minutes": 40' in model.calls[-1][1]["content"]

    # 同一周重新生成：覆盖，不多一份
    model.state["out"] = {"comment": "第二版点评。", "advice": ["a", "b", "c"]}
    r2 = c.post(f"/api/weekly/children/{child_id}/reports", json={"week_start": this_week}, headers=auth(parent)).json()
    assert r2["id"] == rep["id"] and r2["comment"] == "第二版点评。"
    page = c.get(f"/api/weekly/children/{child_id}", headers=auth(parent)).json()
    assert len(page["reports"]) == 1 and page["weeks"][0]["done"]
    got = c.get(f"/api/weekly/children/{child_id}/reports/{rep['id']}", headers=auth(parent)).json()
    assert got["child"]["id"] == child_id and got["orgs"]

    # 太早的周、别户、同户没登记的家属都不行
    old = (cn_date(DAY) - timedelta(weeks=10)).isoformat()
    assert (
        c.post(f"/api/weekly/children/{child_id}/reports", json={"week_start": old}, headers=auth(parent)).status_code
        == 400
    )
    for who in ("family", "other"):
        h = auth(people[who])
        assert c.get(f"/api/weekly/children/{child_id}", headers=h).status_code == 404
        assert c.get(f"/api/weekly/children/{child_id}/reports/{rep['id']}", headers=h).status_code == 404


def test_bad_model_reply(c, people, model):  # noqa: F811
    child_id = new_child(c, people["parent"])
    model.state["out"] = "不是 JSON"
    week = weekly.week_start_of(cn_date(DAY)).isoformat()
    r = c.post(f"/api/weekly/children/{child_id}/reports", json={"week_start": week}, headers=auth(people["parent"]))
    assert r.status_code == 502


def test_pick_orgs_by_age():
    with SessionLocal() as db:
        child = db.scalars(select(ChildProfile).where(ChildProfile.nickname == "小雨")).first()
        assert db.scalars(select(WeeklyOrg)).first() is not None
        data = weekly.summary(db, child, weekly.week_start_of(cn_date(DAY)))
        picked = weekly.pick_orgs(db, child, data)
        age = weekly.age_of(child)
        assert picked and all(o.age_min <= age <= o.age_max for o in picked)
