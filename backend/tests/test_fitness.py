"""健身教练（D-133）：问卷校验、大模型排计划（换成假的；不合格重排一次）、打卡、拍照纠正动作（看图换成假的、存储换成字典）、场馆、只看自己的。"""

import json

import pytest
from community_fixtures import fake_storage, upload
from health4_kit import auth, family
from points_kit import ConfirmingClient as TestClient

from app import config
from app.ai import vision
from app.db import SessionLocal
from app.main import app
from app.models.fitness import FitnessVenue
from app.models.storage import StoredFile
from app.services import fitness as svc

PROFILE = {
    "goal": "fat_loss",
    "level": "new",
    "minutes": 30,
    "days_per_week": 3,
    "equipment": ["mat"],
    "limits": "膝盖不好",
}


def plan_reply(weeks: int = 4, days: int = 3, minutes: int = 30) -> str:
    item = {"name": "徒手深蹲", "amount": "2组×10次", "tip": "膝盖对着脚尖"}
    data = {
        "summary": "循序渐进",
        "weeks": [
            {
                "week": w,
                "focus": "熟悉动作",
                "days": [
                    {"day": d, "title": "全身", "minutes": minutes, "items": [item] * 4} for d in range(1, days + 1)
                ],
            }
            for w in range(1, weeks + 1)
        ],
    }
    return json.dumps(data, ensure_ascii=False)


class FakeModel:
    def __init__(self):
        self.replies: list[str] = []
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict], tools: list[dict]) -> dict:
        self.calls.append(messages)
        return {"content": self.replies.pop(0)}


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(svc, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    return fake


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def fam(c):
    return family("健身")


def test_profile(c, fam):
    me = auth(fam["son"])
    assert c.get("/api/fitness/home", headers=me).json()["profile"] is None
    bad = [
        ({**PROFILE, "goal": "fly"}, "请选一个目标"),
        ({**PROFILE, "minutes": 25}, "请选每次能练多久"),
        ({**PROFILE, "days_per_week": 7}, "请选每周练几天"),
        ({**PROFILE, "equipment": ["barbell"]}, "器械选项不对，请刷新再试"),
    ]
    for body, msg in bad:
        r = c.put("/api/fitness/profile", json=body, headers=me)
        assert (r.status_code, r.json()["detail"]) == (400, msg)
    r = c.put("/api/fitness/profile", json={**PROFILE, "equipment": []}, headers=me)
    assert r.json()["equipment"] == ["none"]  # 什么都不选按徒手
    assert c.get("/api/fitness/home", headers=me).json()["profile"]["goal"] == "fat_loss"
    assert c.get("/api/fitness/home", headers=auth(fam["elder"])).json()["profile"] is None  # 只看自己的


def test_plan_and_checkin(c, fam, model):
    me = auth(fam["elder"])
    assert c.post("/api/fitness/plan", headers=me).json()["detail"] == "先填一下问卷，再排计划"
    c.put("/api/fitness/profile", json=PROFILE, headers=me)
    # 第一次只排了 3 周（不合格），重排一次
    model.replies = [plan_reply(weeks=3), "```json\n" + plan_reply() + "\n```"]
    r = c.post("/api/fitness/plan", headers=me)
    assert r.status_code == 201, r.text
    plan = r.json()
    assert len(plan["weeks"]) == 4 and len(plan["weeks"][0]["days"]) == 3 and plan["label"] == "AI 生成"
    assert len(model.calls) == 2 and "膝盖不好" in model.calls[0][1]["content"]
    assert "正好 3 天" in model.calls[0][0]["content"]
    home = c.get("/api/fitness/home", headers=me).json()
    assert home["next"]["week"] == 1 and home["next"]["day"] == 1 and home["stats"]["total"] == 12
    r = c.post("/api/fitness/checkins", json={"week": 1, "day": 1, "feel": "ok", "minutes": 28}, headers=me)
    assert r.status_code == 201 and r.json()["feel_name"] == "刚好"
    dup = c.post("/api/fitness/checkins", json={"week": 1, "day": 1, "feel": "ok"}, headers=me)
    assert (dup.status_code, dup.json()["detail"]) == (409, "这一天已经打过卡了")
    future = c.post("/api/fitness/checkins", json={"week": 3, "day": 1, "feel": "ok"}, headers=me)
    assert (future.status_code, future.json()["detail"]) == (400, "第 3 周还没到，先练这周的")
    for body in ({"week": 1, "day": 9, "feel": "ok"}, {"week": 1, "day": 2, "feel": "meh"}):
        assert c.post("/api/fitness/checkins", json=body, headers=me).status_code == 400
    c.post("/api/fitness/checkins", json={"week": 1, "day": 2, "feel": "hard"}, headers=me)
    c.post("/api/fitness/checkins", json={"week": 1, "day": 3, "feel": "hard"}, headers=me)
    home = c.get("/api/fitness/home", headers=me).json()
    assert home["next"] is None and home["stats"]["done"] == 3 and home["stats"]["rate"] == 100
    assert home["stats"]["too_hard"] and home["stats"]["trained_today"]
    # 两次都不合格：报错，旧计划还在用
    model.replies = [plan_reply(days=2), plan_reply(minutes=90)]
    r = c.post("/api/fitness/plan", headers=me)
    assert (r.status_code, r.json()["detail"]) == (502, "这次计划没排好，请稍后再试")
    assert c.get("/api/fitness/home", headers=me).json()["plan"]["id"] == plan["id"]
    # 别人没有计划，打不了卡
    r = c.post("/api/fitness/checkins", json={"week": 1, "day": 1, "feel": "ok"}, headers=auth(fam["neighbor"]))
    assert r.status_code == 404


def test_form_check(c, fam, monkeypatch):
    fake_storage(monkeypatch)
    me = auth(fam["daughter"])
    seen = {}

    def fake_many(http, db, images, prompt, *, caller):
        seen["n"], seen["prompt"], seen["caller"] = len(images), prompt, caller
        reply = {
            "visible": True,
            "exercise": "深蹲",
            "good": ["脚跟踩稳"],
            "fixes": [{"problem": f"问题{i}", "how": "这样改"} for i in range(6)],
            "safety": "膝盖疼就少蹲一点",
        }
        return vision.VisionResult(json.dumps(reply, ensure_ascii=False), 300, 80, 0.01)

    monkeypatch.setattr(vision, "describe_many", fake_many)
    ids = [upload(c, "/api/fitness/uploads", me) for _ in range(2)]
    r = c.post("/api/fitness/forms", json={"exercise": "深蹲", "file_ids": ids}, headers=me)
    assert r.status_code == 201, r.text
    form = r.json()
    assert seen["n"] == 2 and "「深蹲」" in seen["prompt"] and seen["caller"] == "fitness-form"
    assert len(form["advice"]["fixes"]) == 4 and form["label"] == "AI 生成"  # 最多 4 条
    with SessionLocal() as db:
        assert all(db.get(StoredFile, i) is None for i in ids)  # 照片看完就删
    assert [f["id"] for f in c.get("/api/fitness/forms", headers=me).json()] == [form["id"]]
    assert c.get(f"/api/fitness/forms/{form['id']}", headers=auth(fam["son"])).status_code == 404
    r = c.post("/api/fitness/forms", json={"exercise": "倒立", "file_ids": ids}, headers=me)
    assert (r.status_code, r.json()["detail"]) == (400, "先选是哪个动作")
    many = [upload(c, "/api/fitness/uploads", me) for _ in range(4)]
    assert c.post("/api/fitness/forms", json={"exercise": "深蹲", "file_ids": many}, headers=me).status_code == 400


def test_parse_form_not_visible():
    got = svc.parse_form(
        '{"visible": false, "good": ["好"], "fixes": [{"problem": "x", "how": "y"}], "safety": "侧面全身入镜再拍"}'
    )
    assert got == {"visible": False, "exercise": "", "good": [], "fixes": [], "safety": "侧面全身入镜再拍"}


def test_venues(c, fam):
    with SessionLocal() as db:
        db.add_all(
            [
                FitnessVenue(
                    name="测试球场",
                    kind="basketball",
                    address="北门",
                    hours="全天",
                    price="免费",
                    distance_m=50,
                    tags=[],
                ),
                FitnessVenue(
                    name="测试健身房",
                    kind="gym",
                    address="2 楼",
                    hours="6-22",
                    price="免费",
                    distance_m=10,
                    tags=["器械"],
                ),
            ]
        )
        db.commit()
    me = auth(fam["tenant"])
    gyms = c.get("/api/fitness/venues", params={"kind": "gym"}, headers=me).json()
    assert "测试健身房" in [v["name"] for v in gyms] and all(v["kind"] == "gym" for v in gyms)
    assert c.get("/api/fitness/venues", params={"kind": "zoo"}, headers=me).status_code == 400
    assert c.get("/api/fitness/venues/999999", headers=me).status_code == 404
