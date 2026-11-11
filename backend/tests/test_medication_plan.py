"""AI 用药提醒第 3 周（A3-36～A3-40）：吃多久与疗程结束日、改提醒时间与停用、今天的安排；配伍知识与配伍提醒；
授权家属看计划和记录、没授权看不到。配伍知识检索要连百炼，真检索的命中率见 agents/evals/reports/medication-interactions.md。
"""

import tomllib
from datetime import timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.agent import medication as interactions
from app.db import SessionLocal
from app.main import app
from app.models.elders import Elder, FamilyContact
from app.models.houses import Building, House, Resident
from app.models.medication import TAKEN, Medication, MedicationDose, MedicationPlan
from app.rules import medication as rules
from app.security import create_resident_token
from app.services import medication as med
from app.timeutil import cn_today, utcnow


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def fam(c) -> dict[str, Resident]:
    """老人和老伴同户；女儿住另一套房，是老人档案里登记的家属；邻居和老人没关系。老人、女儿都同意过。"""
    with SessionLocal() as db:
        building = Building(name="配伍测试楼")
        db.add(building)
        db.flush()
        a, b, n = (House(building=building, unit="2", room=r) for r in ("0101", "0102", "0103"))
        db.add_all([a, b, n])
        db.flush()
        rows = {
            "elder": Resident(house=a, name="王奶奶", phone="19966660001", relation="业主", activated=True),
            "wife": Resident(house=a, name="王爷爷", phone="19966660002", relation="家属", activated=True),
            "daughter": Resident(house=b, name="王女儿", phone="19966660003", relation="业主", activated=True),
            "neighbor": Resident(house=n, name="邻居", phone="19966660004", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.flush()
        db.add(Elder(house_id=a.id, resident_id=rows["elder"].id, name="王奶奶", age=78))
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
    for who in ("elder", "daughter"):
        c.post("/api/medication/consent", headers=auth(rows[who]))
    return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def add(c, who: Resident, for_: Resident | None = None, **fields):
    body = {"name": "甲钴胺片", "spec": "0.5mg×20片", "dose": 1, "dose_unit": "片", "times_per_day": 3, **fields}
    if for_ is not None:
        body["resident_id"] = for_.id
    return c.post("/api/medication/meds", json=body, headers=auth(who))


# ---- 提醒计划：吃多久、疗程结束日（A3-36）----


@pytest.mark.parametrize(
    ("fields", "days"),
    [
        ({"spec": "0.5mg×20片", "dose": 1, "dose_unit": "片", "times_per_day": 3}, 7),  # 6 天 18 片，第 7 天吃剩下 2 片
        ({"spec": "0.25g×48片", "dose": 2, "dose_unit": "片", "times_per_day": 2}, 12),
        ({"spec": "12g×10袋", "dose": 1, "dose_unit": "袋", "times_per_day": 2}, 5),
        ({"spec": "100 ml", "dose": 10, "dose_unit": "ml", "times_per_day": 3}, 4),  # 整瓶，一天 30ml
        ({"spec": "0.3g x 20粒", "dose": 1, "dose_unit": "粒", "times_per_day": 1}, 20),
    ],
)
def test_box_course_end(fields, days):
    c = med.Confirmed(name="药", course="box", **fields)
    start = cn_today()
    assert med.end_of_course(c, start) == start + timedelta(days=days - 1)


@pytest.mark.parametrize(
    "fields",
    [
        {"spec": "5ml:24.4mg", "dose": 1, "dose_unit": "滴"},  # 滴眼液看不出一瓶多少滴
        {"spec": "0.1g", "dose": 100, "dose_unit": "mg"},  # 单位对不上
        {"spec": "20g", "dose": None, "dose_unit": ""},  # 外用适量
        {"spec": "", "dose": 1, "dose_unit": "片"},
    ],
)
def test_box_course_needs_amount(fields):
    c = med.Confirmed(name="药", course="box", times_per_day=2, **fields)
    with pytest.raises(HTTPException) as e:
        med.end_of_course(c, cn_today())
    assert e.value.detail == "从规格里算不出一盒能吃几天，请选「吃到某一天」"


def test_course_and_plan(c, fam):
    elder = fam["elder"]
    today = cn_today()
    r = add(c, elder, course="box")
    assert r.status_code == 200, r.text
    assert r.json()["end_date"] == (today + timedelta(days=6)).isoformat()
    assert r.json()["times"] == list(rules.DEFAULT_TIMES[3])
    r = add(
        c,
        elder,
        name="阿莫西林胶囊",
        spec="0.25g×24粒",
        dose=2,
        dose_unit="粒",
        course="date",
        end_date=(today + timedelta(days=4)).isoformat(),
    )
    assert r.json()["end_date"] == (today + timedelta(days=4)).isoformat()
    long = add(c, elder, name="苯磺酸氨氯地平片", spec="5mg×28片", times_per_day=1)
    assert long.json()["end_date"] is None  # 不选就是一直吃
    for fields, message in [
        ({"course": "date"}, "选了「吃到某一天」，请选是哪一天"),
        ({"course": "date", "end_date": (today - timedelta(days=1)).isoformat()}, "吃到哪一天要选今天到 365 天以内"),
        ({"course": "date", "end_date": (today + timedelta(days=366)).isoformat()}, "吃到哪一天要选今天到 365 天以内"),
        ({"course": "week"}, "吃多久选一直吃、吃完这盒、吃到某一天中的一个"),
    ]:
        bad = add(c, elder, **fields)
        assert bad.status_code == 400 and bad.json()["detail"] == message
    assert add(c, elder, name="硝酸甘油片", as_needed=True, times_per_day=None, course="box").json()["end_date"] is None

    # 今天的安排：按时刻分组，08:00 三个药（甲钴胺、阿莫西林、氨氯地平），必要时吃的不在里面
    t = c.get("/api/medication/today", headers=auth(elder)).json()
    assert t["date"] == today.isoformat()
    slots = {s["at"]: [i["name"] for i in s["items"]] for s in t["slots"]}
    assert slots["08:00"] == ["苯磺酸氨氯地平片", "阿莫西林胶囊", "甲钴胺片"]
    assert "硝酸甘油片" not in str(slots) and {s["items"][0]["status"] for s in t["slots"]} == {"pending"}

    # 改提醒时间、停用
    mid = long.json()["id"]
    r = c.put(f"/api/medication/meds/{mid}/times", json={"times": ["07:30"]}, headers=auth(elder))
    assert r.json()["times"] == ["07:30"]
    bad = c.put(f"/api/medication/meds/{mid}/times", json={"times": ["07:30", "19:00"]}, headers=auth(elder))
    assert bad.status_code == 400 and bad.json()["detail"] == "一天 1 次，提醒时间要填 1 个"
    assert c.post(f"/api/medication/meds/{mid}/stop", headers=auth(elder)).json()["stopped"]
    names = [m["name"] for m in c.get("/api/medication/meds", headers=auth(elder)).json()]
    assert "苯磺酸氨氯地平片" not in names
    bad = c.put(f"/api/medication/meds/{mid}/times", json={"times": ["08:00"]}, headers=auth(elder))
    assert bad.status_code == 400 and bad.json()["detail"] == "这个药已经停用了"
    with SessionLocal() as db:  # 停了的药不再有生效的提醒
        assert not [p for p in db.query(MedicationPlan).filter_by(medication_id=mid) if p.active]


def test_course_over_is_not_taking(c, fam):
    """过了疗程结束日就不算在吃的药，也不出现在今天的安排里。"""
    elder = fam["elder"]
    r = add(c, elder, name="头孢克肟胶囊", spec="0.1g×6粒", dose=1, dose_unit="粒", times_per_day=2, course="box")
    with SessionLocal() as db:
        row = db.get(Medication, r.json()["id"])
        row.start_date, row.end_date = cn_today() - timedelta(days=5), cn_today() - timedelta(days=3)
        db.commit()
    assert "头孢克肟胶囊" not in [m["name"] for m in c.get("/api/medication/meds", headers=auth(elder)).json()]
    t = c.get("/api/medication/today", headers=auth(elder)).json()
    assert "头孢克肟胶囊" not in str(t)


# ---- 配伍知识（A3-38）----


def test_knowledge_is_enough_and_consistent():
    k = interactions.knowledge()
    assert len(k.pairs) >= rules.INTERACTIONS_MIN
    # 每一条都对得上：拿 a 组、b 组各自第一个药名去对，至少报出一条
    for p in k.pairs:
        a, b = k.groups[p.a[0]].drugs[0], k.groups[p.b[0]].drugs[-1]
        assert interactions.clashes(a, "", [(b, "")], k), p.id
    cases = tomllib.loads(interactions.EVAL.read_text(encoding="utf-8"))["case"]
    assert {c["expect"] for c in cases} <= {p.id for p in k.pairs}
    item = interactions.to_item(next(p for p in k.pairs if p.id == "P03"), k)
    assert item["title"] == "P03 阿司匹林 + 布洛芬这类止痛药（非甾体抗炎药）"
    assert "芬必得" in item["content"] and "先问医生或药师" in item["content"]
    assert "还没经卫生服务中心医生或药师审核" in item["source"]


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        ({"group": {"x": {"name": "x", "drugs": []}}, "pair": []}, "有组没写药名"),
        (
            {
                "group": {"x": {"name": "x", "drugs": ["甲"]}},
                "pair": [{"id": "P1", "a": ["x"], "b": ["y"], "risk": "r"}],
            },
            "P1 用了不存在的组：y",
        ),
        (
            {
                "group": {"x": {"name": "x", "drugs": ["甲"]}},
                "pair": [{"id": "P1", "a": ["x"], "b": ["x"], "risk": "r"}] * 2,
            },
            "编号有重复",
        ),
    ],
)
def test_knowledge_checks(raw, message):
    with pytest.raises(ValueError, match=message):
        interactions.parse(raw)


def test_eval_report(monkeypatch):
    """检索评测的判分：标准答案排进前 3 算命中（真检索要百炼，这里换成假的）。"""

    def fake(db, http, query):
        return [type("H", (), {"chunk": type("C", (), {"title": "P03 x"})()})()] if "布洛芬" in query else []

    monkeypatch.setattr(interactions, "search_interactions", fake)
    rows = interactions.run_eval(None, None)
    text = interactions.report(rows)
    assert f"命中：1 / {len(rows)}" in text and "| 我在吃阿司匹林护心，腰疼能吃布洛芬吗 | P03 | P03 | ✓ |" in text


# ---- 配伍提醒（A3-39）----


@pytest.mark.parametrize(
    ("new", "route", "taking", "expect"),
    [
        ("布洛芬缓释胶囊", "口服", [("阿司匹林肠溶片", "口服")], [("P03", "阿司匹林肠溶片")]),
        ("阿司匹林肠溶片", "", [("布洛芬缓释胶囊", "")], [("P03", "布洛芬缓释胶囊")]),  # 反过来也对得上
        ("芬必得", "", [("双氯芬酸钠缓释片", "")], [("P04", "双氯芬酸钠缓释片")]),  # 同类重复
        ("新康泰克", "", [("苯磺酸氨氯地平片", ""), ("二甲双胍", "")], [("P26", "苯磺酸氨氯地平片")]),
        ("双氯芬酸二乙胺乳胶剂", "外用", [("阿司匹林肠溶片", "")], []),  # 外用的不比
        ("布洛芬缓释胶囊", "", [("双氯芬酸二乙胺乳胶剂", "外用")], []),
        ("甲钴胺片", "", [("阿司匹林肠溶片", ""), ("华法林钠片", "")], []),
        ("阿司匹林肠溶片", "", [("阿司匹林肠溶片", "")], []),  # 同一个药不算冲突
        ("硝酸甘油片", "舌下含服", [("西地那非", "")], [("P44", "西地那非")]),
    ],
)
def test_clashes(new, route, taking, expect):
    assert [(x.pair, x.with_name) for x in interactions.clashes(new, route, taking)] == expect


def test_clash_api(c, fam):
    """样例冲突：老伴在吃阿司匹林，再加布洛芬时提示；只提示，照样能加。"""
    wife = fam["wife"]
    c.post("/api/medication/consent", headers=auth(wife))
    add(c, wife, name="阿司匹林肠溶片", spec="100mg×30片", times_per_day=1)
    r = c.post("/api/medication/clashes", json={"name": "布洛芬缓释胶囊", "route": "口服"}, headers=auth(wife)).json()
    assert r["items"] == [{"pair": "P03", "with_name": "阿司匹林肠溶片", "risk": r["items"][0]["risk"]}]
    assert r["advice"] == "可能有冲突，先问医生或药师" and r["reviewed"] is False
    assert add(c, wife, name="布洛芬缓释胶囊", spec="0.3g×20粒", dose_unit="粒", times_per_day=2).status_code == 200
    ok = c.post("/api/medication/clashes", json={"name": "维生素C片"}, headers=auth(wife)).json()
    assert ok["items"] == []


# ---- 家属查看（A3-40）----


def test_family_needs_authorization(c, fam):
    elder, daughter, neighbor = fam["elder"], fam["daughter"], fam["neighbor"]
    c.post("/api/medication/consent", headers=auth(neighbor))
    mid = next(m["id"] for m in c.get("/api/medication/meds", headers=auth(elder)).json() if m["times"])

    def blocked(who: Resident):
        for url in ("/api/medication/meds", "/api/medication/today", "/api/medication/viewers"):
            r = c.get(url, params={"resident_id": elder.id}, headers=auth(who))
            assert r.status_code == 404 and r.json()["detail"] == "没有这位居民", url
        r = c.get(f"/api/medication/meds/{mid}", headers=auth(who))
        assert r.status_code == 404 and r.json()["detail"] == "没有这个药"
        assert (
            c.put(f"/api/medication/meds/{mid}/times", json={"times": ["08:00"]}, headers=auth(who)).status_code == 404
        )
        assert add(c, who, elder).status_code == 404
        assert elder.id not in [p["id"] for p in c.get("/api/medication/people", headers=auth(who)).json()]

    # 女儿登记成家属联系人了，但老人还没签授权书：看不到
    with SessionLocal() as db:
        elder_row = db.query(Elder).filter_by(resident_id=elder.id).one()
        db.add(FamilyContact(elder_id=elder_row.id, name="王女儿", phone=daughter.phone, relation="女儿"))
        db.add(
            FamilyContact(elder_id=elder_row.id, name="王外孙", phone="19966660099", relation="外孙")
        )  # 没有居民账号
        db.commit()
    blocked(daughter)
    blocked(neighbor)

    # 签了授权书：女儿能看计划、今天的安排和服药记录，能帮着加药；邻居还是看不到
    with SessionLocal() as db:
        elder_row = db.query(Elder).filter_by(resident_id=elder.id).one()
        elder_row.consent_at = utcnow()
        plan = db.query(MedicationPlan).filter_by(medication_id=mid, active=True).first()
        db.add(
            MedicationDose(
                plan_id=plan.id,
                medication_id=mid,
                resident_id=elder.id,
                due_at=med.due_at(cn_today(), plan.at),
                status=TAKEN,
                recorded_at=utcnow(),
                method="button",
            )
        )
        db.commit()
    people = {p["name"]: p["kind"] for p in c.get("/api/medication/people", headers=auth(daughter)).json()}
    assert people == {"王女儿": "me", "王奶奶": "authorized"}
    meds = c.get("/api/medication/meds", params={"resident_id": elder.id}, headers=auth(daughter)).json()
    assert mid in [m["id"] for m in meds]
    detail = c.get(f"/api/medication/meds/{mid}", headers=auth(daughter)).json()
    assert [h["status"] for h in detail["history"]] == [TAKEN]
    today = c.get("/api/medication/today", params={"resident_id": elder.id}, headers=auth(daughter)).json()
    assert TAKEN in str(today)
    assert (
        add(c, daughter, elder, name="维生素D滴剂", spec="", dose=1, dose_unit="粒", times_per_day=1).status_code == 200
    )
    viewers = c.get("/api/medication/viewers", headers=auth(elder)).json()
    assert viewers == [
        {"name": "王爷爷", "relation": "家属", "kind": "household", "bound": True},
        {"name": "王女儿", "relation": "女儿", "kind": "authorized", "bound": True},
        {"name": "王外孙", "relation": "外孙", "kind": "authorized", "bound": False},
    ]
    blocked(neighbor)
