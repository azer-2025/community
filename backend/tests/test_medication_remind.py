"""AI 用药提醒第 4、5 周：到点提醒与外呼（A4-36）、服药打卡与电话按键回调（A4-37）、漏吃告诉家属（A4-38）、
给用药 MCP 的内部接口（A4-39）、电话里的称呼和念法（A5-37）、续药提醒（A5-38）。规则见 docs/rules/medication.md。

定时任务不起线程，直接 `jobs.run("medication.remind", now)`；now 用今天往后几天的固定时刻，各测试用自己的居民，只断言自己的人。
短信、外呼、公众号消息现在只记录不真发（notify 结果 logged），断言的是记录。
"""

import re
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import SERVICE_TOKEN
from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder, FamilyContact
from app.models.houses import Building, House, Resident
from app.models.medication import (
    MISSED,
    PENDING,
    TAKEN,
    Medication,
    MedicationCall,
    MedicationConsent,
    MedicationDose,
    MedicationPlan,
)
from app.rules import medication as rules
from app.security import create_resident_token
from app.services import jobs, notify
from app.services import medication as med
from app.timeutil import cn_today, utcnow

DAY = cn_today() + timedelta(days=3)  # 测试里的「那天」：药都是今天开始吃的，往后几天都在吃
SERVICE = {"Authorization": f"Bearer {SERVICE_TOKEN}"}


def at(hm: str, minutes: float = 0, day=DAY) -> datetime:
    """那天北京时间 hm 再过 minutes 分钟 → 库里的 UTC。"""
    return med.due_at(day, hm) + timedelta(minutes=minutes)


def run(now: datetime):
    r = jobs.run("medication.remind", now)
    assert r is not None and r.ok, r.result if r else "没抢到锁"
    return r


@pytest.fixture(scope="module", autouse=True)
def c():
    """先起中台：空库时启动会灌演示数据，要在本文件建居民之前灌，不然编号撞车。"""
    with TestClient(app) as client:
        yield client


_n = iter(range(1000))


def person(db, house, name: str, relation="业主") -> Resident:
    r = Resident(house=house, name=name, phone=f"1997777{next(_n):04d}", relation=relation, activated=True)
    db.add(r)
    db.flush()
    return r


def family() -> dict[str, int]:
    """一户：刘奶奶（78 岁，有老人档案）和老伴；女儿住别的楼，是档案里的家属联系人，绑定过；
    档案里还登记了一个没绑定的外孙。另一户：赵爷爷没有老人档案，和儿子同住。每次调用建一套新的。"""
    with SessionLocal() as db:
        b = Building(name=f"提醒测试楼{next(_n)}")
        db.add(b)
        db.flush()
        h1, h2, h3 = (House(building=b, unit="1", room=f"0{i}01") for i in (1, 2, 3))
        db.add_all([h1, h2, h3])
        db.flush()
        elder = person(db, h1, "刘桂芳")
        wife = person(db, h1, "刘老伴", "家属")
        daughter = person(db, h2, "刘女儿")
        zhao = person(db, h3, "赵德明")
        son = person(db, h3, "赵儿子", "家属")
        archive = Elder(house_id=h1.id, resident_id=elder.id, name=elder.name, age=78, consent_at=utcnow())
        archive.contacts = [
            FamilyContact(name="刘女儿", phone=daughter.phone, relation="女儿", priority=1),
            FamilyContact(name="刘外孙", phone=f"1990000{elder.id:04d}", relation="外孙", priority=2),
        ]
        db.add(archive)
        for r in (elder, zhao, daughter):
            db.add(MedicationConsent(resident_id=r.id, version=rules.CONSENT_VERSION))
        db.commit()
        return {
            "grandson": f"1990000{elder.id:04d}",
            "elder": elder.id,
            "wife": wife.id,
            "daughter": daughter.id,
            "zhao": zhao.id,
            "son": son.id,
        }


def add_med(resident_id: int, name: str, times: list[str], dose=1.0, unit="片", spec="", timing="after_meal", **kw):
    with SessionLocal() as db:
        m = Medication(
            resident_id=resident_id,
            name=name,
            spec=spec,
            dose=dose,
            dose_unit=unit,
            times_per_day=len(times),
            timing=timing,
            created_by=resident_id,
            start_date=cn_today(),
            **kw,
        )
        db.add(m)
        db.flush()
        db.add_all(MedicationPlan(medication_id=m.id, at=t, dose=dose) for t in times)
        db.commit()
        return m.id


def doses(resident_id: int) -> list[MedicationDose]:
    with SessionLocal() as db:
        return list(
            db.scalars(
                select(MedicationDose).where(MedicationDose.resident_id == resident_id).order_by(MedicationDose.due_at)
            )
        )


def calls(resident_id: int) -> list[MedicationCall]:
    with SessionLocal() as db:
        q = select(MedicationCall).where(MedicationCall.resident_id == resident_id).order_by(MedicationCall.id)
        return list(db.scalars(q))


def sent(**who) -> list:
    with SessionLocal() as db:
        return notify.sent_to(db, "medication", **who)


def auth(resident_id: int) -> dict[str, str]:
    with SessionLocal() as db:
        r = db.get(Resident, resident_id)
        return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


# ---- A4-36 到点提醒 ----


def test_remind_on_time_then_call_then_retry():
    f = family()
    elder = f["elder"]
    add_med(elder, "甲钴胺片", ["08:00"], timing="after_meal")
    add_med(elder, "苯磺酸氨氯地平片", ["08:00", "20:00"], timing="")

    run(at("07:59"))  # 没到点：不建记录、不发
    assert doses(elder) == [] and sent(resident_id=elder) == []

    run(at("08:00"))  # 到点：两样药合成一条，公众号消息 + 站内信各一条
    assert [d.status for d in doses(elder)] == [PENDING, PENDING]
    msgs = sent(resident_id=elder)
    assert sorted(m.channel for m in msgs) == ["app", "wechat"]
    body = msgs[0].body
    assert (
        body.startswith("刘桂芳，08:00 该吃药了：")
        and "甲钴胺片 1片（饭后）" in body
        and "苯磺酸氨氯地平片 1片" in body
    )
    assert {m.result for m in msgs} == {"sent", "logged"}  # 站内信真发，公众号只记录

    run(at("08:01"))
    run(at("08:29"))  # 同一次只发一回；没到 30 分钟不打电话
    assert len(sent(resident_id=elder)) == 2 and calls(elder) == []

    run(at("08:30"))  # 30 分钟没点「已经吃了」：打一通电话到本人手机
    (first,) = calls(elder)
    assert first.due_at == at("08:00") and first.speech_rate == rules.VOICE_SPEECH_RATE
    assert "刘奶奶" not in first.script  # 没选性别：叫全名
    assert first.script.startswith("刘桂芳，您好。") and "请按1" in first.script
    voice = [m for m in sent(resident_id=elder) if m.channel == "voice"]
    assert len(voice) == 1 and voice[0].result == "logged" and voice[0].body == first.script

    run(at("08:35"))  # 没接也没回调：10 分钟后才打第二次
    assert len(calls(elder)) == 1
    run(at("08:40"))
    assert len(calls(elder)) == rules.CALL_MAX
    run(at("09:30"))  # 打够 2 次不再打
    assert len(calls(elder)) == rules.CALL_MAX
    run(at("10:00"))  # 到点 2 小时还没记：记没吃
    assert [d.status for d in doses(elder)] == [MISSED, MISSED]


def test_no_call_at_night_and_no_late_backfill():
    f = family()
    zhao = f["zhao"]
    add_med(zhao, "阿托伐他汀钙片", ["22:00"], timing="bedtime")
    run(at("22:00"))
    assert len(sent(resident_id=zhao)) == 2
    run(at("22:31"))
    run(at("23:00"))
    assert calls(zhao) == []  # 22:00～7:00 只发消息不打电话
    run(at("00:00", day=DAY + timedelta(days=1)))
    assert [d.status for d in doses(zhao)] == [MISSED]

    # 中台停了一阵：到点超过 60 分钟才跑到的，记录照建、不补发消息，到时记没吃
    son = f["son"]
    with SessionLocal() as db:
        db.add(MedicationConsent(resident_id=son, version=rules.CONSENT_VERSION))
        db.commit()
    add_med(son, "二甲双胍片", ["12:00"])
    run(at("13:01"))
    assert [d.status for d in doses(son)] == [PENDING] and sent(resident_id=son) == []
    run(at("13:31"))
    assert calls(son) == []


def test_new_plan_does_not_remind_earlier_times():
    """新加的药、改过的提醒时间，从加好那一刻以后的时间开始提醒，不补前面的。"""
    f = family()
    elder = f["elder"]
    mid = add_med(elder, "维生素D滴剂", ["08:00", "18:00"])
    with SessionLocal() as db:
        for p in db.scalars(select(MedicationPlan).where(MedicationPlan.medication_id == mid)):
            p.created_at = at("09:00")
        db.commit()
    run(at("09:01"))
    assert doses(elder) == []
    run(at("18:00"))
    assert [d.due_at for d in doses(elder)] == [at("18:00")]


# ---- A4-37 服药打卡 ----


def test_take_button_family_and_early(c):
    f = family()
    elder, wife = f["elder"], f["wife"]
    add_med(elder, "甲钴胺片", ["08:00", "12:00", "18:00"])
    # 接口：本人点 08:00；地址里的时间是今天的
    r = c.post("/api/medication/take", json={"at": "08:00"}, headers=auth(elder))
    assert r.status_code == 200 and r.json()["marked"] == 1
    slot = next(s for s in r.json()["today"]["slots"] if s["at"] == "08:00")
    assert slot["state"] == "taken" and slot["method"] == "button"
    assert (
        c.post("/api/medication/take", json={"at": "08:00"}, headers=auth(elder)).json()["marked"] == 0
    )  # 点两次只记一次
    bad = c.post("/api/medication/take", json={"at": "09:00"}, headers=auth(elder))
    assert bad.status_code == 404 and bad.json()["detail"] == "今天 09:00 没有要吃的药"
    assert c.post("/api/medication/take", json={"at": "9点"}, headers=auth(elder)).status_code == 400

    # 老伴（同户成员）帮着点：记「家人帮着记」，告诉本人
    r = c.post("/api/medication/take", json={"resident_id": elder, "at": "12:00"}, headers=auth(wife))
    assert r.status_code == 200
    with SessionLocal() as db:
        d = db.scalars(select(MedicationDose).where(MedicationDose.resident_id == elder)).all()
        noon = next(x for x in d if x.method == "family")
        assert noon.recorded_by == wife and noon.status == TAKEN
    assert any(m.title == "家人帮您记了吃药" for m in sent(resident_id=elder))

    # 提前点了（还没到点）：到点不再发消息、不打电话
    with SessionLocal() as db:
        me, patient = db.get(Resident, elder), db.get(Resident, elder)
        assert med.take(db, me, patient, "18:00", now=at("17:30")) == 1
    run(at("18:00"))
    run(at("18:30"))
    assert [m for m in sent(resident_id=elder) if m.title == "该吃药了"] == [] and calls(elder) == []


def test_missed_can_be_taken_same_day():
    f = family()
    zhao = f["zhao"]
    add_med(zhao, "格列美脲片", ["07:00"])
    run(at("07:00"))
    run(at("09:00"))
    assert doses(zhao)[0].status == MISSED
    with SessionLocal() as db:
        z = db.get(Resident, zhao)
        assert med.take(db, z, z, "07:00", now=at("11:00")) == 1  # 后来想起来吃了
    assert doses(zhao)[0].status == TAKEN and doses(zhao)[0].method == "button"


def test_phone_key_callback(c):
    f = family()
    elder = f["elder"]
    add_med(elder, "甲钴胺片", ["08:00"])
    add_med(elder, "阿司匹林肠溶片", ["08:00"])
    run(at("08:00"))
    run(at("08:30"))
    (call,) = calls(elder)
    url = f"/api/internal/medication/calls/{call.id}/key"
    assert c.post(url, json={"key": "1"}).status_code == 401  # 只认服务令牌
    assert c.post(url, json={"key": "3"}, headers=SERVICE).status_code == 400
    assert c.post("/api/internal/medication/calls/999999/key", json={"key": "1"}, headers=SERVICE).status_code == 404

    r = c.post(url, json={"key": "2"}, headers=SERVICE)  # 按 2：等一会儿，10 分钟后再打
    assert r.status_code == 200 and r.json()["key"] == "2"
    assert c.post(url, json={"key": "2"}, headers=SERVICE).status_code == 200  # 服务商重试同样的
    assert c.post(url, json={"key": "1"}, headers=SERVICE).status_code == 409  # 换了按键不认
    with SessionLocal() as db:  # 回调用的是真实时间，这里挪到测试里的那天 08:31
        db.get(MedicationCall, call.id).answered_at = answered = at("08:31")
        db.commit()
    run(answered + timedelta(minutes=9))
    assert len(calls(elder)) == 1
    run(answered + timedelta(minutes=rules.CALL_RETRY_MINUTES))
    second = calls(elder)[1]

    # 第二通按 1：这个时间的两样药都记吃了，记「电话按 1」
    assert (
        c.post(f"/api/internal/medication/calls/{second.id}/key", json={"key": "1"}, headers=SERVICE).status_code == 200
    )
    got = doses(elder)
    assert [(d.status, d.method, d.recorded_by) for d in got] == [(TAKEN, "phone", elder)] * 2
    run(at("10:00"))
    assert {d.status for d in doses(elder)} == {TAKEN}


# ---- A4-38 漏吃告诉家属 ----


def test_two_misses_tell_family_once():
    f = family()
    elder, daughter, wife = f["elder"], f["daughter"], f["wife"]
    add_med(elder, "苯磺酸氨氯地平片", ["08:00", "20:00"])
    run(at("08:00"))
    run(at("10:00"))  # 第 1 次没吃：不告诉
    assert sent(resident_id=daughter) == []
    run(at("20:00"))
    run(at("22:00"))  # 连着第 2 次没吃：告诉档案里的家属联系人
    to_daughter = sent(resident_id=daughter)
    assert sorted(m.channel for m in to_daughter) == ["app", "wechat"]
    assert to_daughter[0].title == "刘桂芳连着 2 次没吃药" and to_daughter[0].link == f"/s/medication?p={elder}"
    unbound = sent(phone=f["grandson"])  # 没绑定的外孙：短信
    assert [m.channel for m in unbound] == ["sms"] and unbound[0].result == "logged"
    assert sent(resident_id=wife) == []  # 有家属联系人时不发同户成员

    next_day = DAY + timedelta(days=1)
    run(at("08:00", day=next_day))
    run(at("10:00", day=next_day))  # 连着第 3 次：不重复发
    assert len(sent(resident_id=daughter)) == 2
    with SessionLocal() as db:
        assert med.missed_streak(db, elder) == 3

    # 吃了一次重新数：再连着 2 次没吃再发
    with SessionLocal() as db:
        e = db.get(Resident, elder)
        med.take(db, e, e, "20:00", now=at("19:50", day=next_day))
        assert med.missed_streak(db, elder) == 0
    day3 = DAY + timedelta(days=2)
    for hm, close in (("08:00", "10:00"), ("20:00", "22:00")):
        run(at(hm, day=day3))
        run(at(close, day=day3))
    assert len(sent(resident_id=daughter)) == 4


def test_no_contacts_tell_household(c):
    f = family()
    zhao, son = f["zhao"], f["son"]
    add_med(zhao, "格列美脲片", ["07:00", "19:00"])
    for hm, close in (("07:00", "09:00"), ("19:00", "21:00")):
        run(at(hm))
        run(at(close))
    told = sent(resident_id=son)  # 没有老人档案：发给同户成员
    assert sorted(m.channel for m in told) == ["app", "wechat"] and told[0].title == "赵德明连着 2 次没吃药"


def test_family_sees_missed_streak_on_page(c):
    """居民端「今天」带 missed_streak（家属看到提示）和每个时间的提醒状态。"""
    f = family()
    elder, wife = f["elder"], f["wife"]
    mid = add_med(elder, "甲钴胺片", ["08:00"])
    with SessionLocal() as db:  # 前两天都没吃（真实的今天往前）
        for back in (1, 2):
            day = cn_today() - timedelta(days=back)
            db.add(
                MedicationDose(
                    plan_id=db.scalar(select(MedicationPlan.id).where(MedicationPlan.medication_id == mid)),
                    medication_id=mid,
                    resident_id=elder,
                    due_at=med.due_at(day, "08:00"),
                    status=MISSED,
                )
            )
        db.commit()
    t = c.get("/api/medication/today", params={"resident_id": elder}, headers=auth(wife)).json()
    assert t["missed_streak"] == 2
    assert t["slots"][0]["state"] in {"pending", "reminded", "called", "taken", "missed"}


def test_slot_state():
    assert med.slot_state([TAKEN, TAKEN], True, 1) == "taken"
    assert med.slot_state([TAKEN, PENDING], True, 1) == "called"
    assert med.slot_state([TAKEN, MISSED], True, 2) == "missed"
    assert med.slot_state([PENDING], True, 0) == "reminded"
    assert med.slot_state([PENDING], False, 0) == "pending"


# ---- A4-39 给用药 MCP 的内部接口：草稿要本人核对 ----


def test_internal_list_today_and_draft(c):
    f = family()
    elder, wife, daughter = f["elder"], f["wife"], f["daughter"]
    add_med(elder, "甲钴胺片", ["08:00", "20:00"], spec="0.5mg×20片")
    r = c.get("/api/internal/medication/meds", params={"resident_id": elder})
    assert r.status_code == 401
    data = c.get("/api/internal/medication/meds", params={"resident_id": elder}, headers=SERVICE).json()
    assert data["person"] == "刘桂芳" and data["medications"][0]["times"] == ["08:00", "20:00"]
    assert {p["name"] for p in data["people"]} == {"刘桂芳", "刘老伴"}
    # 老伴还没同意：看自己的不行，看老人的可以
    assert c.get("/api/internal/medication/meds", params={"resident_id": wife}, headers=SERVICE).status_code == 403
    r = c.get("/api/internal/medication/today", params={"resident_id": wife, "person_id": elder}, headers=SERVICE)
    assert r.status_code == 200 and [s["at"] for s in r.json()["slots"]] == ["08:00", "20:00"]
    assert r.json()["slots"][0]["medications"] == ["甲钴胺片 1片"]
    # 别人看不到
    r = c.get("/api/internal/medication/today", params={"resident_id": f["zhao"], "person_id": elder}, headers=SERVICE)
    assert r.status_code == 404

    # 女儿替老人在对话里加药：只记草稿，回服务卡；确认页带 draft 预填，确认后才建药
    body = {"resident_id": daughter, "person_id": elder, "name": "阿司匹林肠溶片", "dose": 1, "dose_unit": "片",
            "times_per_day": 1, "timing": "after_meal"}  # fmt: skip
    r = c.post("/api/internal/medication/drafts", json=body, headers=SERVICE)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["confirmed"] is False and out["card"]["type"] == "service"
    assert out["card"]["link"] == f"/s/medication/add?draft={out['draft_id']}&p={elder}"
    names = [
        m["name"] for m in c.get("/api/medication/meds", params={"resident_id": elder}, headers=auth(daughter)).json()
    ]
    assert "阿司匹林肠溶片" not in names
    scan = c.get(f"/api/medication/scans/{out['draft_id']}", headers=auth(daughter)).json()
    assert scan["source"] == "chat" and scan["label"] == "管家记下的"
    assert scan["result"]["usages"][0]["dose_min"] == 1 and scan["result"]["usages"][0]["timing"] == "饭后"
    assert c.get(f"/api/medication/scans/{out['draft_id']}", headers=auth(f["zhao"])).status_code == 404
    confirm = {"resident_id": elder, "scan_id": out["draft_id"], "name": "阿司匹林肠溶片", "dose": 1,
               "dose_unit": "片", "times_per_day": 1, "timing": "after_meal"}  # fmt: skip
    assert c.post("/api/medication/meds", json=confirm, headers=auth(daughter)).status_code == 200
    assert c.get(f"/api/medication/scans/{out['draft_id']}", headers=auth(daughter)).status_code == 404  # 确认过了
    bad = c.post("/api/internal/medication/drafts", json={**body, "dose_unit": "颗"}, headers=SERVICE)
    assert bad.status_code == 400


# ---- A5-37 电话里的称呼和念法 ----


@pytest.mark.parametrize(
    ("name", "gender", "age", "custom", "want"),
    [
        ("张秀英", "female", 52, "", "张阿姨"),
        ("张秀英", "female", 78, "", "张奶奶"),
        ("李建国", "male", 81, "", "李爷爷"),
        ("李建国", "male", 60, "", "李叔叔"),
        ("王芳", "female", 35, "", "王女士"),
        ("周明", "male", None, "", "周叔叔"),  # 没有老人档案：按 45 岁
        ("欧阳淑珍", "female", 75, "", "欧阳奶奶"),  # 复姓
        ("王秀兰", "", 80, "", "王秀兰"),  # 没选性别：叫全名
        ("刘德华", "male", 72, "刘老师", "刘老师"),  # 自己填的称呼
    ],
)
def test_call_name(name, gender, age, custom, want):
    assert med.call_name(name, gender, age, custom) == want


@pytest.mark.parametrize(
    ("hm", "want"),
    [
        ("07:00", "早上七点"),
        ("08:30", "早上八点半"),
        ("10:15", "上午十点十五分"),
        ("12:00", "中午十二点"),
        ("14:05", "下午两点零五分"),
        ("20:00", "晚上八点"),
        ("22:00", "晚上十点"),
    ],
)
def test_spoken_time(hm, want):
    assert med.spoken_time(hm) == want


@pytest.mark.parametrize(
    ("dose", "unit", "want"),
    [(1, "片", "一片"), (0.5, "片", "半片"), (1.5, "片", "一片半"), (2, "粒", "两粒"), (10, "ml", "十毫升"),
     (7.5, "ml", "七点五毫升"), (12, "滴", "十二滴"), (None, "", "适量"), (0.25, "g", "零点二五克")],
)  # fmt: skip
def test_spoken_dose(dose, unit, want):
    assert med.spoken_dose(dose, unit) == want


SCRIPTS = [
    (
        "张阿姨",
        "08:00",
        [med.SlotItem("苯磺酸氨氯地平片", 1, "片", "")],
        "张阿姨，您好。我是社区的用药提醒。现在早上八点了。该吃药了。苯磺酸氨氯地平片，吃一片。吃好了，请按1。等一会儿再吃，请按2。",
    ),
    (
        "李爷爷",
        "12:30",
        [med.SlotItem("盐酸二甲双胍片", 0.5, "片", "with_meal"), med.SlotItem("阿卡波糖片", 2, "片", "with_meal")],
        "李爷爷，您好。我是社区的用药提醒。现在中午十二点半了。该吃药了。盐酸二甲双胍片，吃半片。要随餐吃。"
        "阿卡波糖片，吃两片。要随餐吃。吃好了，请按1。等一会儿再吃，请按2。",
    ),
    (
        "王秀兰",
        "21:00",
        [med.SlotItem("小儿氨酚黄那敏颗粒", 1, "袋", "bedtime"), med.SlotItem("乳果糖口服溶液", 15, "ml", "")],
        "王秀兰，您好。我是社区的用药提醒。现在晚上九点了。该吃药了。小儿氨酚黄那敏颗粒，吃一袋。要睡前吃。"
        "乳果糖口服溶液，吃十五毫升。吃好了，请按1。等一会儿再吃，请按2。",
    ),
]


@pytest.mark.parametrize(("call", "hm", "items", "want"), SCRIPTS)
def test_voice_script(call, hm, items, want):
    text = med.voice_script(call, hm, items)
    assert text == want
    names = [i.name for i in items]
    for sentence in filter(None, re.split(r"[。！？]", text)):  # 句子短：药名那句以外每句不超过 16 字
        if not any(n in sentence for n in names):
            assert len(sentence) <= rules.VOICE_SENTENCE_MAX, sentence
    assert not re.search(r"\d+:\d+|mg|ml|\d\.\d", text.replace("按1", "").replace("按2", ""))  # 不念数字写法和英文单位


def test_voice_settings_api(c):
    f = family()
    elder, wife, zhao = f["elder"], f["wife"], f["zhao"]
    add_med(elder, "甲钴胺片", ["08:00"])
    v = c.get("/api/medication/voice", headers=auth(elder)).json()
    assert v["call_name"] == "刘桂芳" and v["age"] == 78 and v["speech_rate"] == rules.VOICE_SPEECH_RATE
    # 老伴帮着选性别：按 78 岁叫「刘奶奶」，告诉本人
    r = c.put("/api/medication/voice", json={"resident_id": elder, "gender": "female"}, headers=auth(wife))
    assert r.status_code == 200 and r.json()["call_name"] == "刘奶奶"
    assert r.json()["sample"].startswith("刘奶奶，您好。") and "甲钴胺片，吃一片" in r.json()["sample"]
    assert any(m.title == "家人改了用药提醒的称呼" for m in sent(resident_id=elder))
    bad = c.put("/api/medication/voice", json={"gender": "x"}, headers=auth(elder))
    assert bad.status_code == 400
    bad = c.put("/api/medication/voice", json={"gender": "", "custom": "刘" * 11}, headers=auth(elder))
    assert bad.status_code == 400 and bad.json()["detail"] == "称呼不超过 10 个字"
    assert c.put("/api/medication/voice", json={"gender": "male"}, headers=auth(zhao)).json()["call_name"] == "赵叔叔"
    # 到点的消息和电话都用这个称呼
    run(at("08:00"))
    run(at("08:30"))
    assert calls(elder)[-1].script.startswith("刘奶奶，您好。")
    assert any(m.body.startswith("刘奶奶，08:00 该吃药了") for m in sent(resident_id=elder))


# ---- A5-38 续药提醒 ----


def test_supply_and_refill_rules():
    start = cn_today()

    def m(**kw):
        base = {"name": "甲钴胺片", "spec": "0.5mg×20片", "dose": 1.0, "dose_unit": "片", "times_per_day": 2}
        return Medication(**{"as_needed": False, **base, **kw}, start_date=start)

    assert med.supply(m(), start) == (20, 10)
    assert med.supply(m(), start + timedelta(days=4)) == (12, 6)
    assert med.needs_refill(m(), start + timedelta(days=4)) is None  # 还能吃 6 天
    assert med.needs_refill(m(), start + timedelta(days=5)) == 5
    assert med.needs_refill(m(), start + timedelta(days=12)) == 0  # 吃完了还没续
    assert med.supply(m(dose=0.5), start + timedelta(days=3)) == (17, 17)
    assert med.supply(m(spec="5ml:24.4mg", dose_unit="ml"), start) is None  # 看不出一盒多少
    assert med.supply(m(dose_unit="粒"), start) is None  # 单位对不上
    assert med.supply(m(as_needed=True), start) is None
    # 吃完这盒、疗程结束前够吃的不提醒；疗程比一盒长的照样提醒
    assert med.needs_refill(m(end_date=start + timedelta(days=9)), start + timedelta(days=6)) is None
    assert med.needs_refill(m(end_date=start + timedelta(days=30)), start + timedelta(days=6)) == 4
    # 续过的从续的那天算
    assert med.supply(m(stock=30, stock_date=start + timedelta(days=5)), start + timedelta(days=7)) == (26, 13)


def test_refill_job_once_per_purchase(c):
    f = family()
    elder = f["elder"]
    mid = add_med(elder, "甲钴胺片", ["08:00", "20:00"], spec="0.5mg×20片")
    day = cn_today() + timedelta(days=5)  # 还能吃 5 天
    r = jobs.run("medication.refill", med.due_at(day, rules.REFILL_AT))
    assert r and r.ok, r.result if r else ""
    refill_msgs = [m for m in sent(resident_id=elder) if m.title == "甲钴胺片快吃完了"]
    assert sorted(x.channel for x in refill_msgs) == ["app", "wechat"]
    assert "大约还能吃 5 天" in refill_msgs[0].body and refill_msgs[0].link == f"/s/medication/med/{mid}"
    jobs.run("medication.refill", med.due_at(day + timedelta(days=1), rules.REFILL_AT))
    assert len([m for m in sent(resident_id=elder) if m.title == "甲钴胺片快吃完了"]) == 2  # 每买一次只提醒一次

    # 页面：快吃完了；续上药了（又买 2 盒），从今天重新算
    got = c.get(f"/api/medication/meds/{mid}", headers=auth(elder)).json()
    assert got["supply"] == {"left": 20, "days_left": 10, "refill": False}
    r = c.put(f"/api/medication/meds/{mid}/stock", json={"boxes": 2}, headers=auth(elder))
    assert r.status_code == 200 and r.json()["supply"]["left"] == 60
    r = c.put(f"/api/medication/meds/{mid}/stock", json={"left": 3}, headers=auth(elder))
    assert r.json()["supply"] == {"left": 3, "days_left": 1, "refill": True}
    t = c.get("/api/medication/today", headers=auth(elder)).json()
    assert t["refills"] == [{"medication_id": mid, "name": "甲钴胺片", "days_left": 1}]
    bad = c.put(f"/api/medication/meds/{mid}/stock", json={"boxes": 0}, headers=auth(elder))
    assert bad.status_code == 400 and bad.json()["detail"] == "买了几盒填 1～20"
    with SessionLocal() as db:
        assert db.get(Medication, mid).refill_reminded_on == day  # 续过以后的下一轮再提醒
