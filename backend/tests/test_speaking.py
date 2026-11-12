"""口语陪练（D-135）：选课、按住说话（录音直传 → 假听写 → 删录音）、逐词对照与纠错打分、内容安全、练完打分、
时长锁定、家长查看、别人的看不到。"""

import pytest
from kids_kit import FakeModel, auth, c, daytime, files, keys, kid, lock_up, make_people, upload  # noqa: F401
from sqlalchemy import select

from app.db import SessionLocal
from app.models.speaking import SpeakingScene
from app.models.storage import StoredFile
from app.models.study import StudyBlock
from app.routers import speaking as router
from app.rules import children as child_rules
from app.services import speaking

WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64


@pytest.fixture(scope="module")
def people():
    return make_people("口语")


@pytest.fixture
def model(monkeypatch, keys):  # noqa: F811
    reply = {
        "reply": "Sure! Anything to drink?",
        "reply_zh": "好的！要喝点什么吗？",
        "sample": "An orange juice, please.",
        "errors": [{"wrong": "a hamburger", "right": "a hamburger, please", "why": "加上 please 更礼貌"}],
        "better": "I'd like a hamburger, please.",
        "score": 80,
        "praise": "说得很清楚！",
    }
    fake = FakeModel({"口语陪练": lambda m: reply})
    fake.reply = reply
    monkeypatch.setattr(router, "_complete", fake)
    return fake


@pytest.fixture
def heard(monkeypatch):
    said = {"text": "I'd like a hamburger."}
    monkeypatch.setattr(speaking, "transcribe", lambda http, db, path, caller: said["text"])
    return said


def scene_id(level: str = "三年级", title: str = "点餐") -> int:
    with SessionLocal() as db:
        return db.scalar(select(SpeakingScene.id).where(SpeakingScene.level == level, SpeakingScene.title == title))


def test_compare_marks_missing_words():
    words, match = speaking.compare("I'd like a hamburger, please.", "i'd like hamburger please")
    assert [w["w"] for w in words if not w["ok"]] == ["a"]
    assert match == pytest.approx(4 / 5)
    assert speaking.compare("", "anything") == ([], 1.0)
    assert speaking.turn_score(0.8, True, 80) == 80
    assert speaking.turn_score(0.0, False, 66) == 66
    assert speaking.level_of("初二") == "初中"


def test_voice_practice_flow(c, people, model, heard, files):  # noqa: F811
    child_id, kid_h = kid(c, people["parent"])
    home = c.get("/api/speaking/kids/home", headers=kid_h).json()
    assert home["level"] == "三年级"
    assert {s["title"] for s in home["scenes"]} >= {"点餐", "问路", "自我介绍"}
    assert c.get("/api/speaking/kids/home?level=初中", headers=kid_h).json()["level"] == "初中"

    p = c.post("/api/speaking/kids/practices", json={"scene_id": scene_id()}, headers=kid_h).json()
    assert p["turns"][0]["role"] == "ai" and p["turns"][0]["sample"] == "I'd like a hamburger, please."

    file_id = upload(c, files, "/api/speaking/kids/uploads", kid_h, WAV, "audio/wav")
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"file_id": file_id}, headers=kid_h)
    assert r.status_code == 200, r.text
    mine, theirs = r.json()["turns"]
    assert mine["text"] == "I'd like a hamburger." and mine["via"] == "voice"
    assert [w["w"] for w in mine["words"] if not w["ok"]] == ["please"]
    assert mine["errors"][0]["right"] == "a hamburger, please"
    assert mine["score"] == round(4 / 5 * 50 + 80 / 2)
    assert theirs["text"] == "Sure! Anything to drink?" and theirs["sample"] == "An orange juice, please."
    # 录音转完就删：存储里没了，上传记录也没了
    assert files == {}
    with SessionLocal() as db:
        assert db.get(StoredFile, file_id) is None
    # 模型看到场景和孩子说的话
    assert "点餐" in model.calls[-1][0]["content"] and model.calls[-1][-1]["content"] == "I'd like a hamburger."

    # 打字说一句：和上一句「你可以这样说」对照
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"text": "An orange juice please"}, headers=kid_h)
    mine = r.json()["turns"][0]
    assert (
        mine["via"] == "text" and mine["expected"] == "An orange juice, please." and all(w["ok"] for w in mine["words"])
    )

    done = c.post(f"/api/speaking/kids/practices/{p['id']}/finish", headers=kid_h).json()
    assert done["status"] == "done" and done["score"] is not None and done["band"] in ("真棒", "不错", "加油")
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"text": "hi"}, headers=kid_h)
    assert r.status_code == 400

    # 家长能看；同户没登记的家属、别户都看不到
    page = c.get(f"/api/speaking/children/{child_id}/practices", headers=auth(people["parent"])).json()
    assert page["count"] == 1 and page["practices"][0]["score"] == done["score"]
    detail = c.get(f"/api/speaking/children/{child_id}/practices/{p['id']}", headers=auth(people["parent"])).json()
    assert len(detail["turns"]) == 5
    for who in ("family", "other"):
        assert c.get(f"/api/speaking/children/{child_id}/practices", headers=auth(people[who])).status_code == 404


def test_blocked_words_not_sent_to_model(c, people, model, heard):  # noqa: F811
    child_id, kid_h = kid(c, people["parent"])
    p = c.post("/api/speaking/kids/practices", json={"scene_id": scene_id()}, headers=kid_h).json()
    before = len(model.calls)
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"text": "游戏充值 please"}, headers=kid_h)
    mine, theirs = r.json()["turns"]
    assert mine["blocked"] and theirs["text"] == child_rules.BLOCK_REPLY
    assert len(model.calls) == before
    with SessionLocal() as db:
        assert db.scalars(select(StudyBlock).where(StudyBlock.child_id == child_id)).all()

    # 模型的回复命中词表：不显示，换成固定的话
    model.reply["reply"] = "Visit https://example.com"
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"text": "Hello"}, headers=kid_h)
    assert r.json()["turns"][1]["text"] == child_rules.BLOCK_REPLY


def test_kids_token_only_and_lock(c, people, model, monkeypatch):  # noqa: F811
    _, kid_h = kid(c, people["parent"])
    # 居民令牌调不了孩子的接口
    assert c.get("/api/speaking/kids/home", headers=auth(people["parent"])).status_code == 401
    # 别的孩子的练习看不到
    p = c.post("/api/speaking/kids/practices", json={"scene_id": scene_id()}, headers=kid_h).json()
    _, other_h = kid(c, people["other"])
    assert c.get(f"/api/speaking/kids/practices/{p['id']}", headers=other_h).status_code == 404
    # 夜里锁定
    lock_up(monkeypatch)
    r = c.post(f"/api/speaking/kids/practices/{p['id']}/say", json={"text": "Hello"}, headers=kid_h)
    assert r.status_code == 423 and r.json()["message"] == child_rules.QUIET_TEXT


def test_seeded_scenes_cover_every_level(c):  # noqa: F811
    from app.rules.kids_learning import SPEAKING_LEVELS

    with SessionLocal() as db:
        levels = set(db.scalars(select(SpeakingScene.level)))
    assert levels == set(SPEAKING_LEVELS)
