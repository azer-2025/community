"""AI 相册智能搜索（A4-34）：评测集 agents/evals/album/search.toml 里的 10 句话，用假模型（回标准条件）和关键词拆法
各跑一遍，都要找到对的照片；条件换算（节日、年份、月份）、人物对不上和人物识别没开的提示、模型连不上改按关键词。

真模型拆得对不对用 `python -m app.services.album eval-search` 跑（要 DEEPSEEK_API_KEY）。"""

import json
from datetime import date

import httpx
import numpy as np
import pytest
from album_kit import add_photo, auth, clear_album, cn, fake_storage, make_house  # noqa: F401
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.album import AlbumFace, AlbumPerson
from app.models.houses import Resident
from app.services import album as svc
from app.timeutil import utcnow

EVAL = svc.load_search_eval()
TODAY = date.fromisoformat(EVAL["today"])
CASES = EVAL["case"]


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def home(c):
    return make_house("搜索测试楼", "1995555")


@pytest.fixture
def album(home, fake_storage, monkeypatch):  # noqa: F811
    """按评测集建相册：照片、日子、场景；人物识别开着，人物起好名字，「妈妈」是业主标的「这是我」。"""
    owner = home["owner"]
    clear_album(owner)
    keys = {}
    for p in EVAL["photo"]:
        y, m, d = (int(x) for x in p["date"].split("-"))
        keys[p["key"]] = add_photo(fake_storage, owner, cn(y, m, d), tags=tuple(p["tags"]))
    with SessionLocal() as db:
        a = svc.album_of(db, db.get(Resident, owner.id))
        a.face_on_at, a.face_by, a.face_version = utcnow(), owner.id, svc.rules.FACE_CONSENT_VERSION
        persons = {}
        for name in EVAL["names"]:
            person = AlbumPerson(album_id=a.id, name=name, resident_id=owner.id if name == EVAL["me"] else None)
            db.add(person)
            db.flush()
            persons[name] = person.id
        for p in EVAL["photo"]:
            for name in p["people"]:
                db.add(
                    AlbumFace(
                        album_id=a.id,
                        photo_id=keys[p["key"]],
                        person_id=persons[name],
                        x=0.1,
                        y=0.1,
                        w=0.2,
                        h=0.2,
                        score=0.9,
                        embedding=np.zeros(512, np.float32).tobytes(),
                    )
                )
        db.commit()
    monkeypatch.setattr(svc, "cn_today", lambda: TODAY)
    return keys


def fake_llm(monkeypatch, reply):
    """假模型：reply(prompt) → 模型回的话。记下收到的提示词。"""
    seen = []

    async def complete(http, messages, tools):
        seen.append(messages[0]["content"])
        return {"content": reply(messages[0]["content"])}

    monkeypatch.setattr(svc, "complete", complete)
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "test")
    return seen


def found(c, r, q: str, keys: dict) -> tuple[set[str], dict]:
    data = c.get("/api/album/search", params={"q": q}, headers=auth(r)).json()
    back = {v: k for k, v in keys.items()}
    return {back[p["id"]] for p in data["items"]}, data


@pytest.mark.parametrize("case", CASES, ids=[c["q"] for c in CASES])
def test_eval_cases_with_model(c, home, album, monkeypatch, case):
    seen = fake_llm(monkeypatch, lambda prompt: f"```json\n{json.dumps(case['expect'], ensure_ascii=False)}\n```")
    hits, data = found(c, home["owner"], case["q"], album)
    assert hits == set(case["hits"]), data
    assert data["by"] == "llm" and data["total"] == len(case["hits"])
    # 提示词里有今天、家里人物的名字、场景标签
    assert "2026-11-11" in seen[0] and "外婆、爸爸、妈妈、小宝" in seen[0] and "旅行、聚餐" in seen[0]


@pytest.mark.parametrize("case", CASES, ids=[c["q"] for c in CASES])
def test_eval_cases_with_keywords(c, home, album, monkeypatch, case):
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    hits, data = found(c, home["owner"], case["q"], album)
    assert hits == set(case["hits"]), data
    assert data["by"] == "keywords"


def test_every_year_spring_festival(c, home, album, monkeypatch):
    fake_llm(monkeypatch, lambda p: '{"festival": "春节", "people": ["外婆"]}')
    hits, data = found(c, home["owner"], "外婆每年过年的照片", album)
    assert hits == {"cny25-waipo", "cny24-waipo", "cny23-waipo"} and data["time"] == "每年春节"


def test_unknown_person_and_face_off(c, home, album, monkeypatch):
    fake_llm(monkeypatch, lambda p: '{"years": [2025], "festival": "春节", "people": ["舅舅"]}')
    hits, data = found(c, home["owner"], "去年春节和舅舅", album)
    assert hits == {"cny25-waipo", "cny25-home"}  # 舅舅对不上，按其他条件找
    assert "没有叫「舅舅」的人物" in data["notes"][0]
    c.delete("/api/album/face", headers=auth(home["owner"]))  # 户主关了人物识别
    fake_llm(monkeypatch, lambda p: '{"people": ["外婆"]}')
    hits, data = found(c, home["owner"], "外婆", album)
    assert hits == set() and "人物识别还没开" in data["notes"][0]


def test_nothing_understood_and_bad_input(c, home, album, monkeypatch):
    fake_llm(monkeypatch, lambda p: "我不太明白")
    hits, data = found(c, home["owner"], "随便看看", album)
    assert hits == set() and "换个说法" in data["notes"][-1]
    assert c.get("/api/album/search", params={"q": "  "}, headers=auth(home["owner"])).status_code == 400
    assert c.get("/api/album/search", params={"q": "很" * 41}, headers=auth(home["owner"])).status_code == 400


def test_model_down_falls_back_to_keywords(c, home, album, monkeypatch):
    async def down(http, messages, tools):
        raise httpx.ConnectError("连不上")

    monkeypatch.setattr(svc, "complete", down)
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "test")
    hits, data = found(c, home["owner"], "前年过年的照片", album)
    assert hits == {"cny24-waipo"} and data["by"] == "keywords"


def test_trashed_not_found(c, home, album, monkeypatch):
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    c.delete(f"/api/album/photos/{album['dog26']}", headers=auth(home["owner"]))
    assert found(c, home["owner"], "家里狗狗的照片", album)[0] == set()


def test_other_household_sees_nothing(c, home, album, monkeypatch):
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    assert found(c, home["other"], "家里狗狗的照片", album)[0] == set()


# ---- 条件换算（不连库） ----


def test_conditions_festival_and_months():
    cond = svc.conditions_of({"years": [2025], "festival": "春节"}, TODAY)
    assert cond.ranges == [(date(2025, 1, 26), date(2025, 2, 5))] and cond.time_text == "2025年春节（1月26日～2月5日）"
    assert svc.conditions_of({"years": [2025], "festival": "国庆"}, TODAY).ranges == [
        (date(2025, 10, 1), date(2025, 10, 7))
    ]
    every = svc.conditions_of({"festival": "中秋"}, TODAY)
    assert len(every.ranges) == 17 and (date(2026, 9, 24), date(2026, 9, 27)) in every.ranges  # 2010～2026 年
    summer = svc.conditions_of({"years": [2025], "months": [6, 7, 8]}, TODAY)
    assert summer.ranges[0] == (date(2025, 6, 1), date(2025, 6, 30)) and summer.time_text == "2025年6～8月"
    # 只说月份：按最近一次（今天 11 月 11 日：12 月是去年的，3 月是今年的）
    assert svc.conditions_of({"months": [12, 3]}, TODAY).ranges == [
        (date(2025, 12, 1), date(2025, 12, 31)),
        (date(2026, 3, 1), date(2026, 3, 31)),
    ]
    span = svc.conditions_of({"date_from": "2025-10-08", "date_to": "2025-10-01"}, TODAY)
    assert span.ranges == [(date(2025, 10, 1), date(2025, 10, 8))]


def test_conditions_drop_bad_values():
    cond = svc.conditions_of(
        {
            "years": [2099, "去年", 1800],
            "months": [13],
            "festival": "端午",
            "people": ["", 3, "外婆"],
            "scenes": ["开会", "宠物"],
        },
        TODAY,
    )
    assert (cond.ranges, cond.people, cond.scenes) == ([], ["外婆"], ["宠物"])


def test_keyword_parse():
    names = ["外婆", "小宝"]
    assert svc.keyword_parse("大前年冬天的照片", TODAY, names)["years"] == [2023]
    got = svc.keyword_parse("我和外婆十二月去爬山", TODAY, names)
    assert got["months"] == [12] and set(got["scenes"]) == {"风景", "运动"} and got["people"] == ["外婆", "我"]
    assert svc.keyword_parse("我们家的全家福", TODAY, names)["people"] == []  # 「我们」不是「我」
    assert svc.keyword_parse("奶奶的照片", TODAY, names)["people"] == ["奶奶"]  # 称呼照原话


def test_parse_reply():
    assert svc.parse_reply('好的：{"years": [2025]}') == {"years": [2025]}
    assert svc.parse_reply("没有") == {} and svc.parse_reply("{坏的}") == {} and svc.parse_reply("[1]") == {}


def test_eval_script_scoring(monkeypatch):
    """评测脚本（真模型跑）的判分：假模型回标准答案就是 10 / 10，回空就是 0。"""
    by_q = {c["q"]: c["expect"] for c in CASES}
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "test")

    async def right(query, today, names):
        return by_q[query], "llm"

    monkeypatch.setattr(svc, "understand", right)
    assert "对了 10 / 10 句" in svc.eval_search()

    async def wrong(query, today, names):
        return {}, "llm"

    monkeypatch.setattr(svc, "understand", wrong)
    assert "对了 0 / 10 句" in svc.eval_search()


def test_voice_search_request_body_and_existing_get_match(c, home, album, monkeypatch):
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    h = auth(home["owner"])
    q = "去年过年的照片"
    expected = c.get("/api/album/search", params={"q": q}, headers=h)
    actual = c.post("/api/album/search/voice", json={"q": q}, headers=h)
    assert expected.status_code == actual.status_code == 200
    assert actual.json() == expected.json()


def test_voice_search_keeps_only_active_photos_from_this_home(c, home, album, fake_storage, monkeypatch):  # noqa: F811
    monkeypatch.setattr(svc, "DEEPSEEK_API_KEY", "")
    h = auth(home["owner"])
    other = add_photo(fake_storage, home["other"], cn(2025, 1, 29), tags=("聚餐",))
    wanted, removed = album["cny25-waipo"], album["cny25-home"]
    assert c.delete(f"/api/album/photos/{removed}", headers=h).status_code in (200, 204)
    payload = {"q": "去年过年的照片", "photo_ids": [wanted, removed, other]}
    result = c.post("/api/album/search/voice", json=payload, headers=h)
    assert result.status_code == 200
    assert {row["id"] for row in result.json()["items"]} == {wanted}
    foreign = c.post("/api/album/search/voice", json=payload, headers=auth(home["other"]))
    assert foreign.status_code == 200
    assert {row["id"] for row in foreign.json()["items"]} == {other}
    assert c.post("/api/album/search/voice", json=payload).status_code == 401


@pytest.mark.parametrize("ids", [[], [0], ["1"], [True], [1] * (svc.rules.SEARCH_RESULTS_MAX + 1)])
def test_voice_search_validates_optional_candidate_ids(c, home, ids):
    response = c.post("/api/album/search/voice", json={"q": "昨天的", "photo_ids": ids}, headers=auth(home["owner"]))
    assert response.status_code == 422
