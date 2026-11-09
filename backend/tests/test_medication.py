"""AI 用药提醒（A2-49～A2-52）：本人同意、同户成员帮着加药、识别结果解析、确认才建药和提醒、评测集与判分；
连存储的整条流程（直传照片 → 识别 → 照片删掉 → 确认）要 STORAGE_TEST_ENDPOINT（同 tests/test_storage.py）。
识别不连百炼：换成假的 vision.describe，只看中台怎么用它的结果。真模型的准确率见评测报告（agents/evals/reports/）。
"""

import json
import os
import tomllib
from dataclasses import asdict

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.ai import vision
from app.ai.client import AiError
from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.medication import Medication, MedicationPlan, MedicationScan
from app.models.storage import StoredFile
from app.rules import medication as rules
from app.security import create_resident_token
from app.services import medication as med
from app.storage import client as storage
from app.storage.buckets import BUCKETS

needs_storage = pytest.mark.skipif(
    not os.getenv("STORAGE_TEST_ENDPOINT"), reason="要连 RustFS：CI 的 backend-test 里跑，本地设 STORAGE_TEST_ENDPOINT"
)
BOXES = tomllib.loads((med.BOXES_DIR / "boxes.toml").read_text(encoding="utf-8"))["box"]

GOOD_REPLY = """```json
{"readable": true, "name": "盐酸二甲双胍片", "spec": "0.25g×48片", "route": "口服",
 "usages": [{"who": "", "dose_min": 1, "dose_max": 2, "unit": "片", "times_min": 2, "times_max": 3, "timing": "餐中或餐后"}],
 "as_needed": false, "see_leaflet": false, "usage_text": "口服。一次1～2片，一日2～3次，餐中或餐后服用。"}
```"""


# ---- 识别结果解析与评测判分（A2-50、A2-52）----


def test_parse_reply():
    got = med.parse(GOOD_REPLY)
    assert got.readable and got.name == "盐酸二甲双胍片" and got.spec == "0.25g×48片"
    assert asdict(got.usages[0]) == {
        "who": "",
        "dose_min": 1.0,
        "dose_max": 2.0,
        "unit": "片",
        "times_min": 2,
        "times_max": 3,
        "timing": "餐中或餐后",
    }
    # 外用「适量」：没有每次用量
    got = med.parse('{"name": "双氯芬酸二乙胺乳胶剂", "usages": [{"dose_min": null, "unit": null, "times_min": 3}]}')
    assert got.usages[0].dose_min is None and got.usages[0].unit == "" and got.usages[0].times_min == 3
    assert not med.parse('{"readable": true, "name": ""}').readable  # 没认出药名就算没认出来
    with pytest.raises(med.RecognizeError):
        med.parse("这是一盒降糖药")
    with pytest.raises(med.RecognizeError):
        med.parse('{"name": "甲", "usages": [{"dose_min": "一片"}]}')


def test_eval_set_is_complete():
    assert len(BOXES) == 20 and len({b["id"] for b in BOXES}) == 20
    for b in BOXES:
        assert (med.BOXES_DIR / b["file"]).is_file(), b["file"]
        assert b["name"] and b["spec"] and b["hard"]
        assert b.get("see_leaflet") or b["usages"], b["id"]


def recognized_like(box: dict) -> med.Recognized:
    """按标准答案拼一个识别结果（写法故意和标准答案不完全一样，测统一写法）。"""
    return med.Recognized(
        readable=True,
        name=box["name"].replace("Ⅱ", "II"),
        spec=box["spec"].replace("×", "*").replace("mg", "毫克"),
        usages=[med.Usage(**{**u, "unit": u.get("unit", ""), "who": "某人群"}) for u in box["usages"]],
        as_needed=box.get("as_needed", False),
        see_leaflet=box.get("see_leaflet", False),
    )


def test_judge():
    for box in BOXES:
        assert med.judge(box, recognized_like(box)) == [], box["id"]
    box = next(b for b in BOXES if b["id"] == "M02")
    wrong = recognized_like(box)
    wrong.usages[0].times_max = 2  # 一日2～3次认成2次
    assert med.judge(box, wrong) == ["用法用量"]
    two = next(b for b in BOXES if b["id"] == "M11")
    only_one = recognized_like(two)
    only_one.usages = only_one.usages[1:]  # 两种用法只认出一种
    assert med.judge(two, only_one) == ["用法用量"]
    leaflet = next(b for b in BOXES if b["id"] == "M16")
    guessed = recognized_like(leaflet)
    guessed.see_leaflet, guessed.usages = (
        False,
        [med.Usage(dose_min=1, dose_max=1, unit="粒", times_min=1, times_max=1)],
    )
    assert med.judge(leaflet, guessed) == ["用法用量", "详见说明书"]  # 凭药名去猜用法算错


def test_box_eval_and_report(monkeypatch):
    """评测能重跑：照片交给模型（这里是假的），逐盒判分出报告；模型出错的那盒记成没认出来。"""
    answers = {b["file"]: b for b in BOXES}

    def fake_describe(http, db, image, prompt, *, caller):
        assert prompt == med.RECOGNIZE_PROMPT and caller == "medication-box-eval"
        if image.name == "M20.jpg":
            raise AiError("模拟：百炼返回 500")
        box = answers[image.name]
        got = recognized_like(box)
        if image.name == "M02.jpg":
            got.usages[0].times_max = 2
        return vision.VisionResult(json.dumps(asdict(got), ensure_ascii=False), 100, 50, 0.001)

    monkeypatch.setattr(vision, "describe", fake_describe)
    with SessionLocal() as db:
        rows = med.box_eval(httpx.Client(), db)
    text = med.report(rows)
    assert "正确：18 / 20 = 90%" in text
    assert "| M02 | 手拿、侧面竖排小字、一次1～2片一日2～3次 | ✗ | 用法用量 |" in text
    assert "| M20 |" in text and "没认出来" in text
    assert "某人群：一次1片，一日1次；某人群：一次1～2片，一日3次" in text  # M11 两种用法都列出


# ---- 接口：同意、同户成员、确认才建药（A2-49、A2-51）----


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict[str, Resident]:
    """一套房：老人（业主）、儿子（家属）、租客（租户组）；另一套房一位业主。"""
    with SessionLocal() as db:
        building = Building(name="用药测试楼")
        db.add(building)
        db.flush()
        a, b = House(building=building, unit="1", room="0301"), House(building=building, unit="1", room="0302")
        db.add_all([a, b])
        db.flush()
        rows = {
            "elder": Resident(house=a, name="用药老人", phone="19955550001", relation="业主", activated=True),
            "son": Resident(house=a, name="用药儿子", phone="19955550002", relation="家属", activated=True),
            "tenant": Resident(house=a, name="用药租客", phone="19955550003", relation="租户", activated=True),
            "other": Resident(house=b, name="别户业主", phone="19955550004", relation="业主", activated=True),
        }
        db.add_all(rows.values())
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def add(c, who: Resident, for_: Resident | None = None, **fields):
    body = {"name": "甲钴胺片", "spec": "0.5mg×20片", "dose": 1, "dose_unit": "片", "times_per_day": 3, **fields}
    if for_ is not None:
        body["resident_id"] = for_.id
    return c.post("/api/medication/meds", json=body, headers=auth(who))


def test_needs_own_consent(c, people):
    elder, son = people["elder"], people["son"]
    assert c.get("/api/medication/consent").status_code == 401
    r = c.get("/api/medication/consent", headers=auth(elder)).json()
    assert r == {"agreed": False, "version": rules.CONSENT_VERSION, "items": list(rules.CONSENT_ITEMS)}
    r = add(c, elder)
    assert r.status_code == 403 and r.json()["detail"] == "您还没同意使用用药提醒"
    # 儿子同意的是他自己，替不了老人
    assert c.post("/api/medication/consent", headers=auth(son)).json()["agreed"]
    r = add(c, son, elder)
    assert r.status_code == 403
    assert r.json()["detail"] == "用药老人还没同意使用用药提醒，要用药老人本人在自己手机上打开用药提醒点一次同意"
    upload = {"resident_id": elder.id, "filename": "a.jpg", "content_type": "image/jpeg", "size": 100}
    assert c.post("/api/medication/uploads", json=upload, headers=auth(son)).status_code == 403
    c.post("/api/medication/consent", headers=auth(elder))
    people_list = c.get("/api/medication/people", headers=auth(son)).json()
    assert {p["name"]: p["agreed"] for p in people_list} == {"用药老人": True, "用药儿子": True}  # 租客不同组


def test_household_only(c, people):
    elder = people["elder"]
    for who in ("tenant", "other"):  # 同一套房的租户组、别的户
        r = add(c, people[who], elder)
        assert r.status_code == 404 and r.json()["detail"] == "没有这位居民"
        r = c.get("/api/medication/meds", params={"resident_id": elder.id}, headers=auth(people[who]))
        assert r.status_code == 404


def test_confirm_builds_medication_and_default_plan(c, people):
    elder, son = people["elder"], people["son"]
    r = add(c, son, elder)  # 儿子帮老人加
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["times"] == list(rules.DEFAULT_TIMES[3]) and out["resident_id"] == elder.id and not out["from_scan"]
    r = add(c, elder, name="阿托伐他汀钙片", spec="20mg×7片", times_per_day=1, timing="bedtime")
    assert r.json()["times"] == [rules.BEDTIME] and r.json()["timing_text"] == "睡前"
    r = add(c, elder, name="复方甘草口服溶液", dose=7.5, dose_unit="ml", times_per_day=2, times=["21:30", "07:30"])
    assert r.json()["times"] == ["07:30", "21:30"] and r.json()["dose"] == 7.5
    r = add(c, elder, name="硝酸甘油片", as_needed=True, times_per_day=None)  # 必要时吃：不建定时提醒
    assert r.json()["as_needed"] and r.json()["times"] == []
    r = add(c, elder, name="双氯芬酸二乙胺乳胶剂", dose=None, dose_unit="", route="外用", times_per_day=3)
    assert r.json()["dose"] is None and len(r.json()["times"]) == 3  # 外用「适量」没有每次用量
    names = [m["name"] for m in c.get("/api/medication/meds", headers=auth(elder)).json()]
    assert names[:2] == ["双氯芬酸二乙胺乳胶剂", "硝酸甘油片"] and "甲钴胺片" in names


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"name": " "}, "药名不能为空"),
        ({"name": "药" * 61}, "药名不超过 60 个字"),
        ({"dose": 0}, "每次用量要大于 0"),
        ({"dose_unit": "勺"}, "用量单位选片、粒、袋、ml、滴、支、喷、贴、g、mg中的一个"),
        ({"timing": "半夜"}, "什么时候吃选不限、饭前、随餐、饭后、空腹、睡前中的一个"),
        ({"times_per_day": 7}, "一天几次填 1～6；不是定时吃的选「必要时吃」"),
        ({"times_per_day": None}, "一天几次填 1～6；不是定时吃的选「必要时吃」"),
        ({"times": ["8:00", "12:00", "18:00"]}, "提醒时间要写成 08:00 这样：8:00"),
        ({"times": ["08:00", "12:00"]}, "一天 3 次，提醒时间要填 3 个"),
    ],
)
def test_confirm_checks(c, people, fields, message):
    r = add(c, people["elder"], **fields)
    assert r.status_code == 400 and r.json()["detail"] == message


def test_unconfirmed_scan_builds_nothing(c, people):
    """识别结果只是草稿：没确认就没有药、没有提醒；确认一次后不能再拿同一次识别加第二遍。"""
    elder, son = people["elder"], people["son"]
    with SessionLocal() as db:
        row = MedicationScan(resident_id=elder.id, scanned_by=son.id, result=asdict(med.parse(GOOD_REPLY)))
        db.add(row)
        db.commit()
        scan_id = row.id
        before = db.scalar(select(func.count(MedicationPlan.id)))
        assert db.scalar(select(func.count(Medication.id)).where(Medication.scan_id == scan_id)) == 0
    r = add(c, son, elder, scan_id=scan_id, name="盐酸二甲双胍片", dose=1, times_per_day=2)
    assert r.status_code == 200 and r.json()["from_scan"]
    with SessionLocal() as db:
        assert db.get(MedicationScan, scan_id).medication_id == r.json()["id"]
        assert db.scalar(select(func.count(MedicationPlan.id))) == before + 2
    again = add(c, son, elder, scan_id=scan_id, name="盐酸二甲双胍片", dose=1, times_per_day=2)
    assert again.status_code == 400 and again.json()["detail"] == "这次识别的药已经加过了"
    other = add(c, son, son, scan_id=scan_id)  # 识别是给老人的，拿去给自己加不行
    assert other.status_code == 404 and other.json()["detail"] == "没有这次识别"


# ---- 连存储：直传照片 → 识别 → 照片删掉 → 确认 ----


def upload_photo(c, who: Resident, for_: Resident, name: str) -> int:
    data = (med.BOXES_DIR / name).read_bytes()
    body = {"resident_id": for_.id, "filename": name, "content_type": "image/jpeg", "size": len(data)}
    form = c.post("/api/medication/uploads", json=body, headers=auth(who)).json()
    sent = httpx.post(form["url"], data=form["fields"], files={"file": (name, data, "image/jpeg")})
    assert sent.status_code in (200, 204), sent.text
    return form["id"]


@needs_storage
def test_scan_deletes_photos_and_waits_for_confirm(c, people, monkeypatch):
    storage.ensure_buckets({"medication": BUCKETS["medication"]})
    elder, son = people["elder"], people["son"]
    seen = {}

    def fake_many(http, db, images, prompt, *, caller):
        seen["images"] = [p.stat().st_size for p in images]
        return vision.VisionResult(GOOD_REPLY, 1200, 150, 0.0027)

    monkeypatch.setattr(vision, "describe_many", fake_many)
    ids = [upload_photo(c, son, elder, "M02.jpg"), upload_photo(c, son, elder, "M01.jpg")]
    with SessionLocal() as db:
        keys = [db.get(StoredFile, i).key for i in ids]
    r = c.post("/api/medication/scan", json={"resident_id": elder.id, "file_ids": ids}, headers=auth(son))
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["label"] == "AI 识别" and out["result"]["name"] == "盐酸二甲双胍片"
    assert out["result"]["usages"][0]["times_max"] == 3 and len(seen["images"]) == 2
    for key in keys:
        assert storage.inspect(BUCKETS["medication"], key) is None  # 照片识别完就删了
    with SessionLocal() as db:  # 没确认，不建药（按这次识别查：前面的测试给老人加过同名的药）
        assert db.scalar(select(func.count(Medication.id)).where(Medication.scan_id == out["id"])) == 0
        assert db.get(MedicationScan, out["id"]).medication_id is None
    r = add(c, son, elder, scan_id=out["id"], name="盐酸二甲双胍片", spec="0.25g×48片", dose=1, times_per_day=2)
    assert r.status_code == 200 and r.json()["times"] == list(rules.DEFAULT_TIMES[2])
    with SessionLocal() as db:
        assert db.get(MedicationScan, out["id"]).medication_id == r.json()["id"]


@needs_storage
def test_scan_service_down_still_deletes_photo(c, people, monkeypatch):
    storage.ensure_buckets({"medication": BUCKETS["medication"]})
    elder = people["elder"]

    def broken(http, db, image, prompt, *, caller):
        raise AiError("模拟：百炼超时")

    monkeypatch.setattr(vision, "describe", broken)
    file_id = upload_photo(c, elder, elder, "M03.jpg")
    with SessionLocal() as db:
        key = db.get(StoredFile, file_id).key
    r = c.post("/api/medication/scan", json={"file_ids": [file_id]}, headers=auth(elder))
    assert r.status_code == 502 and r.json()["detail"] == "识别服务暂时连不上，请稍后再试，或者手动填写"
    assert storage.inspect(BUCKETS["medication"], key) is None
    r = c.post("/api/medication/scan", json={"file_ids": []}, headers=auth(elder))
    assert r.status_code == 400 and r.json()["detail"] == "拍 1～2 张：药盒正面一张、写着用法用量的那面一张"
