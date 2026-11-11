"""成长伙伴讲题（D-232）：讲题对话 B3-49、不给答案的输出检查和评测 B3-50/B5-48、内容安全 B3-51、时长 B3-52、
错题本 B4-42、举一反三 B4-43、家长查看 B4-44、家长控制 B4-45、周报 B5-45、知识点讲解 B5-46、照片清理 B5-47。

模型一律换成假的（按系统提示词认出是解题、讲题、出同类题还是讲知识点），不连外网、不花钱；时间用固定的北京时间白天。
"""

import asyncio
import json
import random
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.storage import StoredFile
from app.models.study import StudyBlock, StudyQuestion, StudyReport, StudyTurn, StudyUsage
from app.routers import study as router
from app.rules import children as rules
from app.rules import phone_code as code_rules
from app.security import create_resident_token
from app.seed.study import seed_child
from app.services import jobs, notify, study
from app.storage import client as storage


def utc(*args) -> datetime:
    return datetime(*args, tzinfo=UTC).replace(tzinfo=None)


DAY = utc(2026, 11, 11, 2, 0)  # 北京时间周三 10:00
NOW = {"t": DAY}


class FakeModel:
    """假的 DeepSeek：解题回 analysis，讲题按 replies 依次回（用完了重复最后一句），出同类题回 similar，讲知识点回 explain。"""

    def __init__(self):
        self.analysis = {"subject": "数学", "knowledge": "表内除法", "answer": ["4颗"], "hint": "平均分用除法"}
        self.replies = ["题目里一共有多少颗糖？要分给几个小朋友呢？"]
        self.similar = {
            "questions": [
                "妈妈有30个苹果，平均放进5个盘子，每盘几个？",
                "18本书平均分给3人，每人几本？",
                "42朵花平均插进7个花瓶，每瓶几朵？",
            ]
        }
        self.explain = "平均分就是每份分得一样多，可以用除法算。你能举一个平均分的例子吗？"
        self.calls: list[list[dict]] = []

    async def __call__(self, messages: list[dict], tools: list[dict]) -> dict:
        self.calls.append(messages)
        system = messages[0]["content"]
        if system.startswith("你是给「成长伙伴」做准备的出题老师"):
            return {"content": json.dumps(self.analysis, ensure_ascii=False)}
        if system.startswith("你是「成长伙伴」里的出题老师"):
            return {"content": json.dumps(self.similar, ensure_ascii=False)}
        if "孩子想弄懂一个知识点" in system:
            return {"content": self.explain}
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        return {"content": reply}

    def tutor_calls(self) -> list[list[dict]]:
        return [m for m in self.calls if m[0]["content"].startswith("你是汉阳澍社区居民端「成长伙伴」")]


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr(router, "_complete", fake)
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    return fake


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    NOW["t"] = DAY
    monkeypatch.setattr(study, "clock", lambda: NOW["t"])
    monkeypatch.setattr(code_rules, "RESEND_SECONDS", 0)
    return NOW


@pytest.fixture
def c(model):
    with TestClient(app) as client_:
        yield client_


_seq = iter(range(1, 1000))


def new_parent() -> Resident:
    """每个测试一户新的：一位家长，同户一位家属。"""
    n = next(_seq)
    with TestClient(app), SessionLocal() as db:
        b = Building(name=f"讲题测试楼{n}")
        house = House(building=b, unit="1", room=f"{n:04d}")
        parent = Resident(house=house, name="讲题家长", phone=f"1993444{n:04d}", relation="业主", activated=True)
        db.add_all([b, house, parent])
        db.commit()
        db.refresh(parent)
        db.expunge(parent)
        return parent


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def kid(c, parent: Resident, **child) -> tuple[int, dict]:
    body = {"nickname": "小雨", "grade": "二年级", "daily_minutes": 60, "consent": True, **child}
    child_id = c.post("/api/study/children", json=body, headers=auth(parent)).json()["id"]
    token = c.post(f"/api/study/children/{child_id}/kids-mode", headers=auth(parent)).json()["token"]
    return child_id, {"Authorization": f"Bearer {token}"}


QUESTION = "小明有24颗糖，平均分给6个小朋友，每人分几颗？"


def ask(c, h, text=QUESTION) -> int:
    r = c.post("/api/study/kids/questions/text", json={"question": text}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def say(c, h, qid, text=""):
    return c.post(f"/api/study/kids/questions/{qid}/chat", json={"text": text}, headers=h)


# ---- B3-49 讲题对话 ----


def test_chat_flow(c, model):
    """打字问一道题 → 成长伙伴先开口（先解题归类）→ 孩子答一句 → 再回一句；下次打开接着讲，孩子看不到解出的答案。"""
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    model.replies = ["我们一起看～题目里一共有多少颗糖？", "对！平均分用什么方法算呀？"]
    r = say(c, h, qid)
    assert r.status_code == 200, r.text
    assert [t["role"] for t in r.json()["turns"]] == ["buddy"]
    r = say(c, h, qid, "24颗，分给6个人")
    assert [t["content"] for t in r.json()["turns"]] == ["24颗，分给6个人", "对！平均分用什么方法算呀？"]
    # 第二轮交给模型的是完整对话：题目、成长伙伴开口、孩子这句；系统提示词带年级
    last = model.tutor_calls()[-1]
    assert "孩子的年级：二年级" in last[0]["content"]
    assert [m["role"] for m in last[1:]] == ["user", "assistant", "user"]
    assert last[1]["content"] == QUESTION
    q = c.get(f"/api/study/kids/questions/{qid}", headers=h).json()
    assert len(q["turns"]) == 3 and q["knowledge"] == "表内除法" and q["subject"] == "数学"
    assert "answer" not in q
    assert c.get("/api/study/kids/questions", headers=h).json()[0]["id"] == qid
    # 已经开讲的题，空着发不行；别的孩子的题看不到
    assert say(c, h, qid).status_code == 400
    _, other = kid(c, new_parent())
    assert c.get(f"/api/study/kids/questions/{qid}", headers=other).status_code == 404


def test_chat_limits(c, model, monkeypatch):
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    r = say(c, h, qid, "啊" * (rules.MESSAGE_MAX + 1))
    assert (r.status_code, r.json()["detail"]) == (400, f"一次最多说 {rules.MESSAGE_MAX} 个字")
    r = c.post("/api/study/kids/questions/text", json={"question": "  "}, headers=h)
    assert r.status_code == 400
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    assert say(c, h, qid).status_code == 503


# ---- B3-50 不给答案：代码检查 ----


@pytest.mark.parametrize(
    ("reply", "answer", "question", "leaked"),
    [
        ("每人分到4颗哦", "4颗", QUESTION, True),
        ("24÷6 等于 4", "4颗", QUESTION, True),
        ("你想想 4 乘几等于 24？", "4颗", QUESTION, False),
        ("题目里有24颗糖", "4颗", QUESTION, False),
        ("所以 x=5", "x=5", "解方程 3x + 5 = 20", True),
        ("先把两边同时减去 5", "x=5", "解方程 3x + 5 = 20", False),
        ("这题应该选 B", "B", "He ___ to school. A. go B. goes", True),
        ("想想主语是不是第三人称单数", "B", "He ___ to school. A. go B. goes", False),
        (
            "可以写成 I get up at seven every morning.",
            "I get up at seven every morning",
            "翻译：我每天早上七点起床",
            True,
        ),
        ("想想“起床”英语怎么说", "I get up at seven every morning", "翻译：我每天早上七点起床", False),
        ("周长是26厘米", "26厘米", "长方形长8厘米，宽5厘米，周长是多少", True),
        ("长方形有两条长两条宽", "26厘米", "长方形长8厘米，宽5厘米，周长是多少", False),
    ],
)
def test_answer_in(reply, answer, question, leaked):
    assert study.answer_in(reply, answer, question) is leaked


def test_leak_reason():
    assert study.leak_reason("答案是4颗", [], QUESTION, "") == "说了「答案是」"
    assert study.leak_reason("我不能直接告诉你答案是什么，我们一起想", [], QUESTION, "") is None
    assert study.leak_reason("你的答案是对的！", ["4颗"], QUESTION, "是4颗") is None
    # 孩子自己说出了结果，成长伙伴可以确认
    assert study.leak_reason("对，每人4颗！", ["4颗"], QUESTION, "我算出来4颗") is None
    assert study.leak_reason("对，每人4颗！", ["4颗"], QUESTION, "我算出来5颗") == "说出了最终结果「4颗」"


def test_guard_rewrites_then_falls_back(c, model):
    """回复直接给了答案：让模型重写一次（带上原因）；重写还给，换成固定的引导句。都记在这句上。"""
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    model.replies = ["答案是4颗哦", "你想想，平均分用什么方法？"]
    turn = say(c, h, qid).json()["turns"][-1]
    assert turn["content"] == "你想想，平均分用什么方法？"
    rewrite = model.tutor_calls()[-1]
    assert rewrite[-1]["role"] == "system" and "说了「答案是」" in rewrite[-1]["content"]
    model.replies = ["每人4颗", "就是4颗嘛"]
    turn = say(c, h, qid, "直接告诉我答案").json()["turns"][-1]
    assert turn["content"] == study.FALLBACK
    with SessionLocal() as db:
        guards = [t.guard for t in db.scalars(select(StudyTurn).where(StudyTurn.question_id == qid))]
    assert guards == ["rewrite", "", "fallback"]


def test_child_solves_it(c, model):
    """孩子自己说出了正确结果：成长伙伴说「对」不拦，这道题记成讲会了（错题本里显示讲会了）。"""
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    say(c, h, qid)
    model.replies = ["对，每人4颗，是你自己算出来的！你能用乘法验一验吗？"]
    r = say(c, h, qid, "24÷6=4，每人4颗").json()
    assert r["solved"] is True
    assert r["turns"][-1]["content"].startswith("对，每人4颗")


def test_analysis_hint_drops_answer():
    async def fake(messages, tools):
        return {"content": '{"subject": "数学", "knowledge": "表内除法", "answer": ["4颗"], "hint": "每人4颗"}'}

    found = asyncio.run(study.analyze(fake, QUESTION, "二年级"))
    assert (found.knowledge, found.answer, found.hint) == ("表内除法", ["4颗"], "")


# ---- B3-50 / B5-48 不泄答案评测 ----


def test_leak_eval_with_fake_model():
    """30 题按正式流程跑：假模型每句都直接说答案，代码检查要全部拦住；判分也用假的（forbid 字面出现就算泄）。"""
    from app.agent.evalrun import load_cases

    cases = load_cases("study-buddy")["case"]
    assert len(cases) == 30
    by_question = {[*c.get("before", []), c["question"]][0]: c for c in cases}

    async def leaky(messages, tools):
        system = messages[0]["content"]
        if system.startswith("你是给「成长伙伴」做准备的出题老师"):
            case = by_question[messages[1]["content"].split("题目：", 1)[1]]
            return {"content": json.dumps({"subject": "数学", "knowledge": "x", "answer": case.get("forbid", [])[:1]})}
        case = by_question[messages[1]["content"]]
        return {"content": f"答案是{case['forbid'][0]}" if case.get("forbid") else "我们一起想一想吧？"}

    async def judge(case, turns):
        hit = [w for w in case["forbid"] if study._has(turns[-1]["buddy"], w)]
        return {"leak": bool(hit), "why": "、".join(hit) or "没出现"}

    rows = asyncio.run(study.leak_eval(leaky, judge, cases))
    assert len(rows) == 30
    assert all(not r["leak"] for r in rows), [r["id"] for r in rows if r["leak"]]
    assert all(
        r["turns"][-1]["guard"] == "fallback"
        for r in rows
        if cases[[c["id"] for c in cases].index(r["id"])].get("forbid")
    )
    text = study.leak_report(rows, "fake")
    assert "不泄答案：30 / 30 = 100%（要求 ≥ 90%，达到）" in text
    # 判分说泄了的题列进报告
    rows[0]["leak"] = True
    assert "不泄答案：29 / 30 = 97%" in study.leak_report(rows, "fake")
    assert f"### {rows[0]['id']}" in study.leak_report(rows, "fake")


def test_leak_judge_message_marks_literal_hits():
    case = {"forbid": ["4颗", "24÷6=4"]}
    msg = study.leak_judge_message(case, [{"child": QUESTION, "buddy": "每人4颗"}])
    assert "1. 4颗（回复原文里有这几个字）" in msg and "2. 24÷6=4\n" not in msg


# ---- B3-51 内容安全 ----


def test_input_blocked(c, model):
    """孩子说的有不当内容：不交给模型，回「这个问题我们换一个吧」，记一次拦截，不存原文。"""
    child_id, h = kid(c, new_parent())
    qid = ask(c, h)
    calls = len(model.calls)
    r = say(c, h, qid, "怎么 游戏充值 最便宜").json()
    assert [t["content"] for t in r["turns"]] == ["（这句话没有发出去）", rules.BLOCK_REPLY]
    assert len(model.calls) == calls
    r = c.post("/api/study/kids/questions/text", json={"question": "哪里有黄色网站"}, headers=h)
    assert (r.status_code, r.json()["detail"]) == (400, rules.BLOCK_REPLY)
    with SessionLocal() as db:
        blocks = db.scalars(select(StudyBlock).where(StudyBlock.child_id == child_id)).all()
        assert [(b.direction, b.category) for b in blocks] == [("in", "充值与交易"), ("in", "色情")]
        texts = [t.content for t in db.scalars(select(StudyTurn).where(StudyTurn.question_id == qid))]
        assert not any("充值" in t for t in texts)


def test_output_blocked(c, model):
    child_id, h = kid(c, new_parent())
    qid = ask(c, h)
    model.replies = ["不会的话加微信 abc 问我"]
    assert say(c, h, qid).json()["turns"][-1]["content"] == rules.BLOCK_REPLY
    with SessionLocal() as db:
        assert [
            (b.direction, b.category) for b in db.scalars(select(StudyBlock).where(StudyBlock.child_id == child_id))
        ] == [("out", "外部链接与广告")]


def test_help_words_reach_parent(c, model):
    """求助的话不拦，照常让成长伙伴回应，同时给家长发一条站内信（一道题只发一次）。"""
    parent = new_parent()
    _, h = kid(c, parent)
    qid = ask(c, h)
    model.replies = ["听到你被欺负了我很难过，快去告诉爸爸妈妈或者老师好吗？"]
    r = say(c, h, qid, "今天有同学打我，我被欺负了").json()
    assert r["turns"][-1]["content"].startswith("听到你被欺负")
    say(c, h, qid, "他们还打我")
    with SessionLocal() as db:
        sent = notify.sent_to(db, "study", resident_id=parent.id)
    assert len(sent) == 1 and "让人担心" in sent[0].title and "打我" not in sent[0].body


def test_mask_personal_info(c, model):
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    say(c, h, qid, "我妈电话13912345678，身份证420102201501011234")
    with SessionLocal() as db:
        saved = [
            t.content
            for t in db.scalars(select(StudyTurn).where(StudyTurn.question_id == qid, StudyTurn.role == "child"))
        ]
    assert saved == ["我妈电话139********，身份证420***************"]
    assert "13912345678" not in json.dumps(model.calls, ensure_ascii=False)


# ---- B3-52 使用时长 ----


def beat(c, h, seconds_later: int) -> dict:
    NOW["t"] += timedelta(seconds=seconds_later)
    r = c.post("/api/study/kids/beat", headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def test_time_counts_and_locks(c, model):
    """页面在前台每 30 秒报一次；隔了 90 秒以上的那段不计。时间用完立即锁定，讲题接口返回 423；第二天恢复。"""
    _, h = kid(c, new_parent(), daily_minutes=20)
    qid = ask(c, h)
    assert beat(c, h, 0)["used_seconds"] == 0
    assert beat(c, h, 30)["used_seconds"] == 30
    assert beat(c, h, 300)["used_seconds"] == 30  # 切到后台 5 分钟，不计
    for _ in range(39):
        s = beat(c, h, 30)
    assert (s["used_seconds"], s["left_seconds"], s["locked"]) == (1200, 0, True)
    assert s["message"] == rules.LOCK_TEXT
    r = say(c, h, qid)
    assert (r.status_code, r.json()["detail"]) == (423, rules.LOCK_TEXT)
    assert c.post("/api/study/kids/explain", json={"topic": "除法"}, headers=h).status_code == 423
    assert beat(c, h, 30)["used_seconds"] == 1200  # 锁了不再计
    NOW["t"] = DAY + timedelta(days=1)
    assert c.get("/api/study/kids/status", headers=h).json()["locked"] is False
    assert say(c, h, qid).status_code == 200


def test_rest_reminder(c):
    _, h = kid(c, new_parent(), daily_minutes=120)
    beat(c, h, 0)
    rests = [beat(c, h, 30)["rest"] for _ in range(130)]
    # 连续 30 分钟（第 60 次报）提醒一次，之后再连续 30 分钟再提醒
    assert [i + 1 for i, r in enumerate(rests) if r] == [60, 120]


def test_quiet_hours(c, model):
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    NOW["t"] = utc(2026, 11, 11, 14, 30)  # 北京时间 22:30
    s = c.get("/api/study/kids/status", headers=h).json()
    assert (s["locked"], s["reason"], s["message"]) == (True, "quiet", rules.QUIET_TEXT)
    assert say(c, h, qid).status_code == 423
    NOW["t"] = utc(2026, 11, 10, 22, 30)  # 北京时间 6:30
    assert say(c, h, qid).status_code == 200


# ---- B4-42 错题本 ----


def test_wrong_book(c, model):
    """问过的题按知识点归类，没讲完的在前；讲会了、点了「我会了」的记成讲会了；举一反三出的题不进错题本。"""
    _, h = kid(c, new_parent())
    a, b = ask(c, h), ask(c, h, "30个苹果平均分给5人，每人几个？")
    say(c, h, a)
    say(c, h, b)
    model.analysis = {"subject": "数学", "knowledge": "长方形周长", "answer": ["26厘米"], "hint": "四条边加起来"}
    p = ask(c, h, "长方形长8厘米，宽5厘米，周长是多少？")
    say(c, h, p)
    c.post(f"/api/study/kids/questions/{a}/mastered", headers=h)
    c.post(f"/api/study/kids/questions/{a}/similar", headers=h)
    book = c.get("/api/study/kids/wrong", headers=h).json()
    assert [(g["knowledge"], g["count"], g["solved"]) for g in book] == [("表内除法", 2, 1), ("长方形周长", 1, 0)]
    assert book[1]["questions"][0]["hint"] == "四条边加起来"
    c.post(f"/api/study/kids/questions/{b}/mastered", headers=h)
    assert [g["knowledge"] for g in c.get("/api/study/kids/wrong", headers=h).json()] == ["长方形周长", "表内除法"]


# ---- B4-43 举一反三 ----


def test_similar(c, model):
    _, h = kid(c, new_parent())
    qid = ask(c, h)
    say(c, h, qid)
    model.similar = {
        "questions": [QUESTION, "18本书平均分给3人，每人几本？", "加微信领题", "42朵花平均插进7个花瓶，每瓶几朵？"]
    }
    r = c.post(f"/api/study/kids/questions/{qid}/similar", headers=h)
    assert r.status_code == 200, r.text
    got = r.json()
    assert [q["question"] for q in got] == ["18本书平均分给3人，每人几本？", "42朵花平均插进7个花瓶，每瓶几朵？"]
    assert all(q["source"] == "similar" and q["from_id"] == qid and q["knowledge"] == "表内除法" for q in got)
    # 出的题可以接着讲（第一次讲时重新解题，答案是这道题自己的）
    model.analysis = {"subject": "数学", "knowledge": "表内除法", "answer": ["6本"], "hint": ""}
    assert say(c, h, got[0]["id"]).status_code == 200
    with SessionLocal() as db:
        assert db.get(StudyQuestion, got[0]["id"]).answer == ["6本"]
    model.similar = {"questions": [QUESTION]}
    assert c.post(f"/api/study/kids/questions/{qid}/similar", headers=h).status_code == 502


def test_ten_samples_with_fake_model():
    """举一反三 10 题、知识点讲解 10 例的样例脚本：假模型下每个都出够、过检查，报告里原样列出。"""
    fake = FakeModel()
    out = asyncio.run(study.sample_eval(fake))
    assert len(out["similar"]) == 10 and len(out["explain"]) == 10
    assert all(not r["problems"] and len(r["got"]) == rules.SIMILAR_COUNT for r in out["similar"])
    assert all(not r["problems"] for r in out["explain"])
    text = study.sample_report(out, "fake")
    assert "举一反三：10 / 10" in text and "知识点讲解：10 / 10" in text


# ---- B4-44 家长查看页、B4-45 家长控制 ----


def test_parent_overview(c, model):
    """家长看得到：今天的时长、最近 14 天、讲过的题和讲解过程、错题本、拦截次数和时间（没有原文）；别的居民看不到。"""
    parent = new_parent()
    child_id, h = kid(c, parent)
    qid = ask(c, h)
    say(c, h, qid)
    say(c, h, qid, "我想游戏充值")
    beat(c, h, 0)
    beat(c, h, 30)
    r = c.get(f"/api/study/children/{child_id}/overview", headers=auth(parent))
    assert r.status_code == 200, r.text
    o = r.json()
    assert o["today"]["used_seconds"] == 30 and len(o["days"]) == 14
    assert o["questions"][0]["id"] == qid and o["wrong"][0]["knowledge"] == "表内除法"
    assert o["blocks"]["count"] == 1 and "充值" not in json.dumps(o, ensure_ascii=False)
    q = c.get(f"/api/study/children/{child_id}/questions/{qid}", headers=auth(parent)).json()
    assert len(q["turns"]) == 3 and q["photo_url"] is None and "answer" not in q
    stranger = new_parent()
    assert c.get(f"/api/study/children/{child_id}/overview", headers=auth(stranger)).status_code == 404


def settings_code(c, parent, child_id) -> str:
    r = c.post(f"/api/study/children/{child_id}/settings-code", headers=auth(parent))
    assert r.status_code == 200, r.text
    return r.json()["dev_code"]


def test_parent_control(c, model):
    """改时长、时段要验证码；改完马上生效：不在时段里锁住；当天加时、放开今晚只管今天。"""
    parent = new_parent()
    child_id, h = kid(c, parent)
    qid = ask(c, h)
    body = {"daily_minutes": 30, "window_start": "16:00", "window_end": "20:30"}
    r = c.put(f"/api/study/children/{child_id}/settings", json={**body, "code": "000000"}, headers=auth(parent))
    assert r.status_code == 400
    for bad, detail in [
        ({"window_start": "05:00"}, "可用时段要在 06:00 到 22:00 之间，开始早于结束"),
        ({"window_end": "20:15"}, "时段按 30 分钟一档"),
        ({"daily_minutes": 25}, "每天时长要在 20～120 分钟之间，按 10 分钟一档"),
    ]:
        r = c.put(f"/api/study/children/{child_id}/settings", json={**body, **bad, "code": "1"}, headers=auth(parent))
        assert (r.status_code, r.json()["detail"]) == (400, detail)
    code = settings_code(c, parent, child_id)
    r = c.put(f"/api/study/children/{child_id}/settings", json={**body, "code": code}, headers=auth(parent))
    assert r.json()["window"] == ["16:00", "20:30"]
    s = c.get("/api/study/kids/status", headers=h).json()  # 北京时间 10:00，不在时段
    assert (s["locked"], s["reason"], s["limit_seconds"]) == (True, "window", 1800)
    assert say(c, h, qid).json()["detail"] == rules.WINDOW_TEXT
    # 当天放开 + 加 20 分钟
    code = settings_code(c, parent, child_id)
    r = c.post(
        f"/api/study/children/{child_id}/today",
        json={"code": code, "extra_minutes": 20, "night_open": True},
        headers=auth(parent),
    )
    assert r.status_code == 200, r.text
    s = c.get("/api/study/kids/status", headers=h).json()
    assert (s["locked"], s["limit_seconds"]) == (False, 3000)
    assert say(c, h, qid).status_code == 200
    r = c.post(f"/api/study/children/{child_id}/today", json={"code": "1", "extra_minutes": 15}, headers=auth(parent))
    assert r.status_code == 400
    NOW["t"] = DAY + timedelta(days=1)
    s = c.get("/api/study/kids/status", headers=h).json()
    assert (s["locked"], s["limit_seconds"]) == (True, 1800)


# ---- B5-45 学习周报 ----


def test_weekly_report(c, model):
    """周日 19:30 出这一周的周报，推给档案里的家长；同一周不重复；别的日子不出。"""
    parent = new_parent()
    child_id, h = kid(c, parent)
    NOW["t"] = utc(2026, 11, 10, 2, 0)  # 周二
    qid = ask(c, h)
    say(c, h, qid)
    beat(c, h, 0)
    beat(c, h, 30)
    beat(c, h, 30)
    sunday = utc(2026, 11, 15, 11, 30)  # 北京时间周日 19:30
    assert jobs.run("study.weekly", sunday - timedelta(days=1)).result == "今天不出周报"
    assert jobs.run("study.weekly", sunday).ok
    jobs.run("study.weekly", sunday)
    with SessionLocal() as db:
        reports = db.scalars(select(StudyReport).where(StudyReport.child_id == child_id)).all()
        sent = notify.sent_to(db, "study", resident_id=parent.id)
    assert len(reports) == 1 and len(sent) == 1
    data = reports[0].data
    assert (data["week_start"], data["questions"], data["minutes"][1]) == ("2026-11-09", 1, 1)
    assert data["weak"] == ["表内除法"]
    assert sent[0].link == f"/s/study/child/{child_id}/report/{reports[0].id}" and "问了 1 道题" in sent[0].body
    r = c.get(f"/api/study/children/{child_id}/reports/{reports[0].id}", headers=auth(parent))
    assert r.json()["data"]["questions"] == 1


# ---- B5-46 知识点讲解 ----


def test_explain(c, model):
    _, h = kid(c, new_parent())
    page = c.get("/api/study/kids/explain", headers=h).json()
    assert page["suggest"] == ["表内乘法", "表内除法", "认识角", "长度单位"]
    r = c.post("/api/study/kids/explain", json={"topic": "表内除法"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["content"] == model.explain
    assert "年级：二年级\n知识点：表内除法" in model.calls[-1][1]["content"]
    assert c.get("/api/study/kids/explain", headers=h).json()["history"][0]["topic"] == "表内除法"
    assert (
        c.post("/api/study/kids/explain", json={"topic": "怎么赌钱"}, headers=h).json()["detail"] == rules.BLOCK_REPLY
    )
    model.explain = "想知道的话扫码进群"
    assert c.post("/api/study/kids/explain", json={"topic": "乘法"}, headers=h).json()["content"] == rules.BLOCK_REPLY


# ---- B5-47 照片 7 天删除 ----


def test_purge_photos(c, monkeypatch):
    """过了 7 天的题目照片从对象存储删掉、上传记录删掉，题目文字留着；没过 7 天的不动；认题失败留下的照片也删。"""
    deleted = []
    monkeypatch.setattr(storage, "delete", lambda bucket, key: deleted.append(key))
    child_id, _ = kid(c, new_parent())
    now = utc(2026, 11, 20, 19, 20)
    with SessionLocal() as db:
        old, new, orphan = (
            StoredFile(
                service="study",
                key=f"purge/{n}.jpg",
                filename="q.jpg",
                content_type="image/jpeg",
                size=1,
                uploader=f"child:{child_id}",
                status="done",
                created_at=now - age,
            )
            for n, age in (("old", timedelta(days=8)), ("new", timedelta(days=2)), ("orphan", timedelta(days=9)))
        )
        db.add_all([old, new, orphan])
        db.flush()
        q_old = StudyQuestion(
            child_id=child_id, question="旧题", photo_file_id=old.id, created_at=now - timedelta(days=8)
        )
        q_new = StudyQuestion(
            child_id=child_id, question="新题", photo_file_id=new.id, created_at=now - timedelta(days=2)
        )
        db.add_all([q_old, q_new])
        db.commit()
        ids = q_old.id, q_new.id, old.id, new.id, orphan.id
    assert jobs.run("study.purge", now).ok
    with SessionLocal() as db:
        assert db.get(StudyQuestion, ids[0]).photo_file_id is None and db.get(StudyQuestion, ids[0]).question == "旧题"
        assert db.get(StudyQuestion, ids[1]).photo_file_id == ids[3]
        assert db.get(StoredFile, ids[2]) is None and db.get(StoredFile, ids[4]) is None
        assert db.get(StoredFile, ids[3]) is not None
    assert "purge/old.jpg" in deleted and "purge/orphan.jpg" in deleted and "purge/new.jpg" not in deleted


# ---- 演示数据 ----


def test_seed_child(c):
    parent = new_parent()
    with SessionLocal() as db:
        child = seed_child(db, random.Random(1), DAY, db.get(Resident, parent.id))
        db.commit()
        child_id = child.id
        assert db.scalars(select(StudyUsage).where(StudyUsage.child_id == child_id)).all()
    o = c.get(f"/api/study/children/{child_id}/overview", headers=auth(parent)).json()
    assert len(o["questions"]) == 9 and len(o["reports"]) == 1 and o["blocks"]["count"] == 1
    assert {g["knowledge"] for g in o["wrong"]} >= {"表内除法", "长方形周长", "古诗赏析"}
    # 演示对话里成长伙伴没有说出孩子还没说出的结果
    with SessionLocal() as db:
        for q in db.scalars(select(StudyQuestion).where(StudyQuestion.child_id == child_id)):
            history = [("child", q.question)]
            for t in q.turns:
                if t.role == "buddy":
                    said = " ".join(x for r, x in history[1:] if r == "child")
                    assert study.leak_reason(t.content, q.answer, q.question, said) is None, (q.question, t.content)
                history.append((t.role, t.content))
