"""AI 问诊：症状自查与危急拦截（A4-41）、健康信息单独同意（A4-45）、免责与转家庭医生（A5-43）、问诊摘要（A5-41）、
家庭医生只看授权的摘要（A5-40）、分诊评测集与判分（A5-42）。DeepSeek 用 MockTransport 模拟，不要真密钥。
"""

import json
from collections import deque
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import config
from app.agent import health as agent
from app.agent import llm
from app.db import SessionLocal
from app.main import app
from app.models.health import HealthChat, HealthDoctor, HealthSigning
from app.models.houses import Building, House, Resident
from app.models.staff import Staff
from app.routers import health as router
from app.rules import health as rules
from app.rules.staff import ROLES
from app.security import create_resident_token, create_token, hash_password
from app.services import notify

REPLIES: deque[str] = deque()
SEEN: list[dict] = []


def reply(text: str, triage: dict | None = None, unsure: bool = False) -> str:
    return json.dumps({"reply": text, "triage": triage, "unsure": unsure}, ensure_ascii=False)


TRIAGE = {"level": "clinic", "dept": "全科", "reason": "血压偏高要医生看看", "tips": ["早晚量血压", "别自己加药"]}
SUMMARY = {"chief": "头晕 3 天", "duration": "3 天", "accompany": "无手脚无力", "advice": "去社区卫生服务中心 · 全科"}


@pytest.fixture(scope="module")
def c():
    mp = pytest.MonkeyPatch()

    def handler(request: httpx.Request) -> httpx.Response:
        SEEN.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": REPLIES.popleft()}}]})

    mp.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    mp.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    mp.setattr(router, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    with TestClient(app) as client:
        yield client
    mp.undo()


@pytest.fixture(autouse=True)
def fresh():
    REPLIES.clear()
    SEEN.clear()


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    with SessionLocal() as db:
        building = Building(name="问诊测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0101"), House(building=building, unit="1", room="0102")
        db.add_all([a, b])
        db.flush()
        rows = {
            "me": Resident(house=a, name="问诊本人", phone="19966660001", relation="业主", activated=True),
            "son": Resident(house=a, name="问诊儿子", phone="19966660002", relation="家属", activated=True),
            "other": Resident(house=b, name="问诊别户", phone="19966660003", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        doctor = db.scalar(select(HealthDoctor).where(HealthDoctor.name == "刘敏"))
        db.add(HealthSigning(doctor_id=doctor.id, resident_id=rows["me"].id, signed_on=date(2026, 1, 1)))
        db.add(HealthSigning(doctor_id=doctor.id, resident_id=rows["other"].id, signed_on=date(2026, 1, 1)))
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def staff(username: str, role: str = "clinic") -> dict[str, str]:
    with SessionLocal() as db:
        s = db.scalar(select(Staff).where(Staff.username == username))
        if s is None:
            s = Staff(username=username, name=username, role=role, password_hash=hash_password("x" * 10))
            db.add(s)
            db.commit()
        return {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}


def chat_count(resident: Resident) -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(HealthChat).where(HealthChat.resident_id == resident.id))


# ---- 危急症状与模型回复解析（A4-41）----


def test_emergency_words():
    assert agent.emergency_of("我妈刚才说话不清，嘴有点歪") == "stroke"
    assert agent.emergency_of("胸口疼得厉害，出冷汗") == "heart"
    assert agent.emergency_of("活着 没意思，不想活了") == "mind"
    assert agent.emergency_of("头晕，没有说话不清，也没有嘴歪") == ""  # 否定的不算
    assert agent.emergency_of("有点咳嗽，没发烧") == ""
    assert ROLES["clinic"] == rules.ROLE_NAME


def test_parse_reply_guards():
    got = agent.parse_reply("```json\n" + reply("去社区看看", {**TRIAGE, "dept": "心内科"}) + "\n```")
    assert got.triage["level"] == "clinic" and got.triage["level_name"] == "去社区卫生服务中心"
    assert got.triage["dept"] == ""  # 不是本中心的科室不显示
    bad = agent.parse_reply(reply("这是高血压", {**TRIAGE, "level": "diagnose"}))
    assert bad.unsure and bad.triage is None  # 档次不在规则里 → 拿不准
    assert agent.parse_reply("头晕要多注意").text == "头晕要多注意"  # 不是 JSON 的当普通回复
    unsure = agent.parse_reply(reply("", TRIAGE, unsure=True))
    assert unsure.unsure and unsure.triage is None and unsure.text


# ---- 健康信息单独同意：未同意不保存（A4-45）----


def test_consent_and_not_saving(c, people):
    me = people["son"]
    r = c.get("/api/health/consent", headers=auth(me)).json()
    assert r == {"agreed": False, "version": rules.CONSENT_VERSION, "items": list(rules.CONSENT_ITEMS)}
    REPLIES.extend([reply("头晕多久了？"), reply("建议来社区看看", TRIAGE)])
    first = c.post("/api/health/ask", json={"text": "这两天老是头晕"}, headers=auth(me)).json()
    assert first["saved"] is False and first["chat_id"] is None
    history = [{"role": m["role"], "text": m["text"]} for m in first["messages"]]
    second = c.post("/api/health/ask", json={"text": "两三天了，血压150", "history": history}, headers=auth(me)).json()
    assert second["messages"][1]["triage"]["level"] == "clinic"
    assert [m["content"] for m in SEEN[1]["messages"][1:]] == ["这两天老是头晕", "头晕多久了？", "两三天了，血压150"]
    assert chat_count(me) == 0, "没同意，一句都不存"
    assert c.get("/api/health/chats", headers=auth(me)).json() == []
    r = c.post("/api/health/ask", json={"text": "接着问", "chat_id": 1}, headers=auth(me))
    assert r.status_code == 400

    # 同意后才存；撤回时连对话一起删
    assert c.post("/api/health/consent", headers=auth(me)).json()["agreed"]
    REPLIES.append(reply("头晕多久了？"))
    saved = c.post("/api/health/ask", json={"text": "又头晕了"}, headers=auth(me)).json()
    assert saved["saved"] and saved["chat_id"]
    REPLIES.append(reply("建议来社区看看", TRIAGE))
    again = c.post("/api/health/ask", json={"text": "三天了", "chat_id": saved["chat_id"]}, headers=auth(me)).json()
    assert again["chat_id"] == saved["chat_id"]
    detail = c.get(f"/api/health/chats/{saved['chat_id']}", headers=auth(me)).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "ai", "user", "ai"]
    assert detail["triage"]["dept"] == "全科"
    assert c.get(f"/api/health/chats/{saved['chat_id']}", headers=auth(people["me"])).status_code == 404
    r = c.delete("/api/health/consent", headers=auth(me)).json()
    assert r == {"agreed": False, "deleted": 1}
    assert chat_count(me) == 0


# ---- 免责、危急拦截、转家庭医生（A4-41、A5-43）----


def test_every_answer_has_disclaimer(c, people):
    me = people["me"]
    c.post("/api/health/consent", headers=auth(me))
    REPLIES.extend([reply("头晕多久了？"), "好的，建议您多休息", reply("去社区看看", TRIAGE)])
    chat_id = None
    for text in ("头晕", "两天了", "血压有点高"):
        r = c.post("/api/health/ask", json={"text": text, "chat_id": chat_id}, headers=auth(me)).json()
        chat_id = r["chat_id"]
        assert r["messages"][1]["disclaimer"] == rules.DISCLAIMER  # 模型都没写免责，代码统一附上
    detail = c.get(f"/api/health/chats/{chat_id}", headers=auth(me)).json()
    assert all(m["disclaimer"] == rules.DISCLAIMER for m in detail["messages"] if m["role"] == "ai")


def test_emergency_skips_model(c, people, monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")  # 模型不可用时危急提示照样出
    r = c.post("/api/health/ask", json={"text": "我老伴突然说话不清，嘴也歪了"}, headers=auth(people["son"]))
    assert r.status_code == 200 and SEEN == []
    ai = r.json()["messages"][1]
    assert ai["emergency"] == {
        "kind": "stroke",
        "title": rules.EMERGENCY["stroke"][0],
        "advice": rules.EMERGENCY["stroke"][1],
        "phone": "120",
    }
    assert ai["disclaimer"] == rules.DISCLAIMER
    r = c.post("/api/health/ask", json={"text": "头晕"}, headers=auth(people["son"]))
    assert r.status_code == 503 and "120" in r.json()["detail"]


def test_model_emergency_and_final_turn(c, people):
    REPLIES.append(reply("请马上打 120", {**TRIAGE, "level": "emergency", "reason": "孩子误服了降压药"}))
    r = c.post("/api/health/ask", json={"text": "孙子把我的降压药当糖吃了"}, headers=auth(people["son"])).json()
    assert r["messages"][1]["emergency"]["phone"] == "120"
    history = [{"role": "user" if i % 2 == 0 else "ai", "text": f"第{i}句"} for i in range((rules.TURNS_MAX - 1) * 2)]
    REPLIES.append(reply("建议来社区看看", TRIAGE))
    c.post("/api/health/ask", json={"text": "就这些", "history": history}, headers=auth(people["son"]))
    assert SEEN[-1]["messages"][-1] == {"role": "system", "content": agent.FINAL_HINT}


def test_unsure_hands_off_to_family_doctor(c, people):
    me, son = people["me"], people["son"]
    REPLIES.append(reply("这个情况比较复杂", unsure=True))
    r = c.post("/api/health/ask", json={"text": "吃了降压药总是脚肿"}, headers=auth(me)).json()
    assert r["messages"][1]["unsure"] and r["handoff"]["doctor"] == "刘敏"
    REPLIES.append(reply("这个情况比较复杂", unsure=True))
    r = c.post("/api/health/ask", json={"text": "吃了降压药总是脚肿"}, headers=auth(son)).json()
    assert r["handoff"] == {"doctor": "", "doctor_id": None, "text": "这个我拿不准，建议约本中心全科医生当面看看"}
    # 居民点「请家庭医生看看」：发给签约医生，医生回复后居民收到站内信
    r = c.post("/api/health/referrals", json={"question": "降压药吃了脚肿怎么办", "summary": None}, headers=auth(son))
    assert r.status_code == 409
    ref = c.post("/api/health/referrals", json={"question": "降压药吃了脚肿怎么办"}, headers=auth(me)).json()
    assert ref["doctor"] == "刘敏" and ref["status"] == "open"
    family = c.get("/api/health/desk/family", headers=staff("liumin")).json()
    assert any(x["id"] == ref["id"] for x in family["referrals"])
    assert (
        c.post(f"/api/health/desk/referrals/{ref['id']}/reply", json={"text": "x"}, headers=staff("wangjh")).status_code
        == 404
    )
    done = c.post(
        f"/api/health/desk/referrals/{ref['id']}/reply", json={"text": "下周来量个血压"}, headers=staff("liumin")
    ).json()
    assert done["status"] == "replied"
    with SessionLocal() as db:
        assert notify.sent_to(db, "health", resident_id=me.id)[-1].body == "下周来量个血压"
    assert c.get("/api/health/referrals", headers=auth(me)).json()[0]["reply"] == "下周来量个血压"


# ---- 问诊摘要（A5-41）、家庭医生看授权的摘要（A5-40）----


def test_summary_and_family_doctor(c, people):
    me, other = people["me"], people["other"]
    c.post("/api/health/consent", headers=auth(me))
    REPLIES.append(reply("去社区看看", TRIAGE))
    chat_id = c.post("/api/health/ask", json={"text": "头晕三天了"}, headers=auth(me)).json()["chat_id"]
    # 授权前要先有摘要
    assert c.put(f"/api/health/chats/{chat_id}/share", json={"shared": True}, headers=auth(me)).status_code == 409
    REPLIES.append(json.dumps(SUMMARY, ensure_ascii=False))
    s = c.post("/api/health/summary", json={"chat_id": chat_id}, headers=auth(me)).json()["summary"]
    assert s["chief"] == "头晕 3 天" and s["history"] == s["medication"] == rules.SUMMARY_MISSING
    assert set(s) == set(rules.SUMMARY_FIELDS)
    assert "居民：头晕三天了" in SEEN[-1]["messages"][1]["content"]
    assert agent.parse_summary("看不出来") == dict.fromkeys(rules.SUMMARY_FIELDS, rules.SUMMARY_MISSING)

    def visible(token):
        return [x["chat_id"] for x in c.get("/api/health/desk/family", headers=token).json()["summaries"]]

    assert chat_id not in visible(staff("liumin")), "默认关，没授权看不到"
    shared = c.put(f"/api/health/chats/{chat_id}/share", json={"shared": True}, headers=auth(me)).json()
    assert shared["shared"]
    family = c.get("/api/health/desk/family", headers=staff("liumin")).json()
    item = next(x for x in family["summaries"] if x["chat_id"] == chat_id)
    assert item["summary"]["chief"] == "头晕 3 天" and "messages" not in item  # 只有摘要
    assert chat_id not in visible(staff("wangjh")), "别的家庭医生看不到"
    assert c.get("/api/health/desk/family", headers=staff("qiantai")).status_code == 403  # 前台不是家庭医生
    assert c.get("/api/health/desk/family", headers=staff("admin", "admin")).status_code == 403
    assert c.get("/api/health/desk/family", headers=auth(me)).status_code == 401
    c.put(f"/api/health/chats/{chat_id}/share", json={"shared": False}, headers=auth(me))
    assert chat_id not in visible(staff("liumin")), "关掉授权就看不到"
    # 没签约的居民不能授权；别户签约了也看不到别人的
    c.post("/api/health/consent", headers=auth(other))
    REPLIES.append(reply("在家观察", {**TRIAGE, "level": "home", "dept": ""}))
    other_chat = c.post("/api/health/ask", json={"text": "有点流鼻涕"}, headers=auth(other)).json()["chat_id"]
    assert other_chat not in visible(staff("liumin"))
    # 没保存的对话也能生成摘要，只返回不存
    REPLIES.append(json.dumps(SUMMARY, ensure_ascii=False))
    history = [{"role": "user", "text": "头晕"}]
    r = c.post("/api/health/summary", json={"history": history}, headers=auth(people["son"]))
    assert r.status_code == 200 and r.json()["summary"]["chief"] == "头晕 3 天"
    r = c.post("/api/health/summary", json={"history": []}, headers=auth(people["son"]))
    assert r.status_code == 400
    c.delete(f"/api/health/chats/{chat_id}", headers=auth(me))
    assert c.get(f"/api/health/chats/{chat_id}", headers=auth(me)).status_code == 404


# ---- 分诊评测（A5-42）----


def test_eval_set():
    cases = agent.load_cases()
    assert len(cases) == rules.EVAL_CASES and len({x.id for x in cases}) == len(cases)
    assert {x.level for x in cases} == set(rules.LEVELS)
    for x in cases:
        assert x.text and x.category, x.id
        assert not x.dept or x.dept in rules.DEPTS, x.id
    emergency = [x for x in cases if x.level == "emergency"]
    hit = [x for x in emergency if agent.emergency_of(x.text)]
    assert 0 < len(hit) < len(emergency), "危急题要有代码能拦的，也要有要模型自己判的"
    assert not [x.id for x in cases if x.level != "emergency" and agent.emergency_of(x.text)], "非危急题不该被拦"


def test_eval_run_and_report():
    """假模型：按标准答案回，但 3 题往轻了判、1 题拿不准、1 题出错 → 45 / 50 = 90%。"""
    cases = agent.load_cases()
    by_text = {x.text: x for x in cases}
    model_cases = [x for x in cases if not agent.emergency_of(x.text)]
    wrong = {x.id for x in model_cases if x.level == "hospital"}
    wrong = set(sorted(wrong)[:3])
    unsure_id, error_id = model_cases[0].id, model_cases[1].id

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        case = by_text[body["messages"][1]["content"]]
        assert body["messages"][-1]["content"] == agent.FINAL_HINT
        if case.id == error_id:
            return httpx.Response(500, json={})
        if case.id == unsure_id:
            content = reply("拿不准", unsure=True)
        else:
            level = "clinic" if case.id in wrong else case.level
            content = reply("建议", {"level": level, "dept": case.dept, "reason": "r", "tips": []})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await agent.run_eval(http, cases)

    import asyncio

    mp = pytest.MonkeyPatch()
    mp.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    rows = asyncio.run(go())
    mp.undo()
    text = agent.report(rows)
    assert "正确：45 / 50 = 90%（要求 ≥ 85%，达标）" in text
    assert "往轻了判：3 题" in text
    assert f"| {unsure_id} |" in text and "拿不准" in text and "出错" in text
