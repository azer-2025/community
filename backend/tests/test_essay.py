"""作文批改（D-135）：拍作文多页认字（照片认完就删）、直接输入、后台批改（逐段点评、错别字病句、分数档、参考范文）、
不代写（太短不批）、内容安全、失败重批、家长查看、别人的看不到。"""

import pytest
from kids_kit import FakeModel, auth, c, daytime, files, keys, kid, lock_up, make_people, upload  # noqa: F401

from app.db import SessionLocal
from app.models.essay import EssayReview
from app.routers import essay as router
from app.rules import children as child_rules
from app.rules import kids_learning as rules
from app.services import essay

JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"x" * 200
TEXT = "秋天到了，公园里的景色真美呀！\n银杏树穿上了金黄色的衣裳，风一吹，叶子像蝴蝶一样飞下来。湖边的菊花开了，五颜六色。\n我爱秋天的公园。"
REVIEW = {
    "paragraphs": [
        {"no": 1, "good": "开头点题", "problem": "", "suggest": "加一句写天气"},
        {"no": 2, "good": "比喻生动", "problem": "只写了看到的", "suggest": "加上闻到的桂花香"},
        {"no": 3, "good": "结尾抒情", "problem": "有点短", "suggest": "说说为什么爱"},
    ],
    "typos": [{"kind": "错别字", "wrong": "衣裳", "right": "衣裳", "why": "示例"}],
    "overall": "条理清楚，比喻生动。",
    "score": 86,
}


@pytest.fixture(scope="module")
def people():
    return make_people("作文")


@pytest.fixture
def model(monkeypatch, keys):  # noqa: F811
    state = {"review": REVIEW, "model": "秋天悄悄地来了……（参考范文）"}
    fake = FakeModel({"批改作文": lambda m: state["review"], "参考范文": lambda m: state["model"]})
    fake.state = state
    monkeypatch.setattr(router, "_complete", fake)
    return fake


def test_photo_ocr_then_review(c, people, model, files, monkeypatch):  # noqa: F811
    pages = iter(["秋天到了，公园里的景色真美呀！联系我13912345678", "我爱秋天的公园。"])
    monkeypatch.setattr(essay, "ocr_page", lambda http, db, path, caller: next(pages))
    child_id, kid_h = kid(c, people["parent"])
    ids = [upload(c, files, "/api/essay/kids/uploads", kid_h, JPEG, "image/jpeg") for _ in range(2)]
    r = c.post("/api/essay/kids/ocr", json={"file_ids": ids}, headers=kid_h)
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "秋天到了，公园里的景色真美呀！联系我139********\n我爱秋天的公园。"
    assert files == {}  # 照片认完就删

    r = c.post(
        "/api/essay/kids/essays",
        json={"title": "秋天的公园", "grade": "三年级", "text": TEXT, "source": "photo"},
        headers=kid_h,
    )
    assert r.status_code == 200, r.text
    rid = r.json()["id"]
    got = c.get(f"/api/essay/kids/essays/{rid}", headers=kid_h).json()  # TestClient 里后台任务已经跑完
    assert got["status"] == "done", got
    assert got["score"] == 86 and got["band"] == "二类文"
    assert [p["suggest"] for p in got["paragraphs"]] == ["加一句写天气", "加上闻到的桂花香", "说说为什么爱"]
    assert got["paragraphs"][1]["text"].startswith("银杏树")
    assert got["typos"][0]["kind"] == "错别字"
    assert got["model_essay"].startswith("秋天") and got["model_label"] == rules.MODEL_ESSAY_LABEL
    assert got["ai_label"] == "AI 生成"
    review_call = next(m for m in model.calls if "批改作文" in m[0]["content"])
    assert "【第2段】银杏树" in review_call[1]["content"] and "三年级" in review_call[0]["content"]

    # 家长能看；别户看不到；别的孩子看不到
    lst = c.get(f"/api/essay/children/{child_id}/essays", headers=auth(people["parent"])).json()
    assert [x["id"] for x in lst["reviews"]] == [rid]
    assert c.get(f"/api/essay/children/{child_id}/essays/{rid}", headers=auth(people["other"])).status_code == 404
    _, other_h = kid(c, people["other"])
    assert c.get(f"/api/essay/kids/essays/{rid}", headers=other_h).status_code == 404


def test_checks(c, people, model, monkeypatch):  # noqa: F811
    _, kid_h = kid(c, people["parent"])
    base = {"title": "我的妈妈", "grade": "三年级", "text": TEXT}
    r = c.post("/api/essay/kids/essays", json={**base, "text": "帮我写一篇作文"}, headers=kid_h)
    assert r.status_code == 400 and r.json()["message"] == rules.TOO_SHORT_TEXT
    assert c.post("/api/essay/kids/essays", json={**base, "grade": "高一"}, headers=kid_h).status_code == 400
    assert c.post("/api/essay/kids/essays", json={**base, "title": ""}, headers=kid_h).status_code == 400
    r = c.post("/api/essay/kids/essays", json={**base, "text": TEXT + "我想去赌场玩"}, headers=kid_h)
    assert r.status_code == 400 and r.json()["message"] == child_rules.BLOCK_REPLY
    assert c.post("/api/essay/kids/ocr", json={"file_ids": [1, 2, 3, 4, 5]}, headers=kid_h).status_code == 400
    assert c.get("/api/essay/kids/home", headers=auth(people["parent"])).status_code == 401
    lock_up(monkeypatch)
    assert c.post("/api/essay/kids/essays", json=base, headers=kid_h).status_code == 423


def test_failed_review_can_retry(c, people, model):  # noqa: F811
    _, kid_h = kid(c, people["parent"])
    model.state["review"] = "不是 JSON"
    rid = c.post(
        "/api/essay/kids/essays", json={"title": "秋天", "grade": "三年级", "text": TEXT}, headers=kid_h
    ).json()["id"]
    got = c.get(f"/api/essay/kids/essays/{rid}", headers=kid_h).json()
    assert got["status"] == "failed" and got["error"]
    model.state["review"] = REVIEW
    r = c.post(f"/api/essay/kids/essays/{rid}/retry", headers=kid_h)
    assert r.status_code == 200
    assert c.get(f"/api/essay/kids/essays/{rid}", headers=kid_h).json()["status"] == "done"
    assert c.post(f"/api/essay/kids/essays/{rid}/retry", headers=kid_h).status_code == 400


def test_seeded_reviews():
    with SessionLocal() as db:
        rows = db.query(EssayReview).filter(EssayReview.status == "done").all()
    assert any(r.model_essay and r.paragraphs for r in rows)
