"""hys-medication 契约测试（A4-39）：每个工具成功、业务失败各一组；加药只记草稿不建药（D-121）；
参数说明里列的单位、时间和规则一致；评测脚本里的模拟工具和真工具一模一样。"""

import itertools

import pytest
from sqlalchemy import func, select

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_medication.server import server

pytestmark = pytest.mark.anyio
_n = itertools.count()


def identity(r) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-medication", user_id=r.id, household_id=r.house_id)


@pytest.fixture
def home(backend):
    """一户：老人（同意过、在吃两样药）和儿子（没同意过）；另一户的人看不到。"""
    from app.models.houses import Building, House, Resident
    from app.models.medication import Medication, MedicationConsent, MedicationPlan
    from app.rules.medication import CONSENT_VERSION
    from app.timeutil import cn_today

    db = backend.db
    b = Building(name=f"用药契约楼{next(_n)}")
    db.add(b)
    db.flush()
    h1, h2 = House(building=b, unit="1", room="0101"), House(building=b, unit="1", room="0102")
    db.add_all([h1, h2])
    db.flush()
    n = next(_n)
    elder = Resident(house=h1, name="孙奶奶", phone=f"1985555{n:02d}01", relation="业主", activated=True)
    son = Resident(house=h1, name="孙儿子", phone=f"1985555{n:02d}02", relation="家属", activated=True)
    other = Resident(house=h2, name="邻居", phone=f"1985555{n:02d}03", relation="业主", activated=True)
    db.add_all([elder, son, other])
    db.flush()
    db.add(MedicationConsent(resident_id=elder.id, version=CONSENT_VERSION))
    for name, times in (("苯磺酸氨氯地平片", ["08:00"]), ("甲钴胺片", ["08:00", "20:00"])):
        m = Medication(resident_id=elder.id, name=name, spec="0.5mg×20片", dose=1, dose_unit="片",
                       times_per_day=len(times), timing="after_meal", created_by=elder.id, start_date=cn_today())  # fmt: skip
        db.add(m)
        db.flush()
        db.add_all(MedicationPlan(medication_id=m.id, at=t, dose=1) for t in times)
    db.commit()
    return {"elder": elder, "son": son, "other": other}


def meds(backend, resident_id: int) -> int:
    from app.models.medication import Medication

    backend.db.expire_all()
    return backend.db.scalar(select(func.count()).select_from(Medication).where(Medication.resident_id == resident_id))


async def test_list_medications(backend, home):
    data = assert_ok(await call(server, "list_medications", {}, identity=identity(home["elder"])))
    assert data["person"] == "孙奶奶"
    assert {m["name"]: m["times"] for m in data["medications"]} == {
        "苯磺酸氨氯地平片": ["08:00"],
        "甲钴胺片": ["08:00", "20:00"],
    }
    assert data["medications"][0]["timing"] == "饭后" and data["medications"][1]["days_left"] is not None
    assert [p["name"] for p in data["people"]] == ["孙奶奶", "孙儿子"]
    # 儿子看老人的：可以；看自己的：没同意过
    by_son = await call(server, "list_medications", {"person_id": home["elder"].id}, identity=identity(home["son"]))
    assert assert_ok(by_son)["person"] == "孙奶奶"
    err = assert_error(await call(server, "list_medications", {}, identity=identity(home["son"])), "not_agreed")
    assert "同意" in err["message"]


async def test_list_errors(backend, home):
    other = identity(home["other"])
    err = assert_error(
        await call(server, "list_medications", {"person_id": home["elder"].id}, identity=other), "not_found"
    )
    assert err["message"] == "没有这位居民"
    nobody = Identity(agent="contract-test", trace_id="t")
    assert_error(await call(server, "list_medications", {}, identity=nobody), "not_bound")
    result = await call(server, "list_medications", {}, identity=None)
    assert result.is_error and "只能经网关调用" in result.content[0].text


async def test_today_doses(backend, home):
    data = assert_ok(await call(server, "today_doses", {}, identity=identity(home["elder"])))
    assert [s["at"] for s in data["slots"]] == ["08:00", "20:00"]
    assert data["slots"][0]["medications"] == ["苯磺酸氨氯地平片 1片", "甲钴胺片 1片"] or data["slots"][0][
        "medications"
    ] == ["甲钴胺片 1片", "苯磺酸氨氯地平片 1片"]
    assert {s["state"] for s in data["slots"]} <= {"pending", "reminded", "called", "taken", "missed"}
    assert data["missed_streak"] == 0 and isinstance(data["refills"], list)
    assert_error(
        await call(server, "today_doses", {"person_id": home["elder"].id}, identity=identity(home["other"])),
        "not_found",
    )


ADD = {"name": "阿司匹林肠溶片", "dose": 1, "dose_unit": "片", "times_per_day": 1, "timing": "after_meal",
       "idempotency_key": "med-1"}  # fmt: skip


async def test_add_medication_is_only_a_draft(backend, home):
    from app.models.medication import MedicationScan

    elder = home["elder"]
    before = meds(backend, elder.id)
    data = assert_ok(await call(server, "add_medication", ADD, identity=identity(elder)))
    assert data["confirmed"] is False and data["person"] == "孙奶奶"
    card = data["card"]
    assert (
        card["type"] == "service"
        and card["service"] == "medication"
        and card["link"].endswith(f"draft={data['draft_id']}")
    )
    assert meds(backend, elder.id) == before  # 不建药、不建提醒
    row = backend.db.get(MedicationScan, data["draft_id"])
    assert row.source == "chat" and row.scanned_by == elder.id and row.medication_id is None
    # 儿子替老人记：草稿记在老人名下，链接带上老人
    by_son = assert_ok(
        await call(server, "add_medication", {**ADD, "person_id": elder.id}, identity=identity(home["son"]))
    )
    assert by_son["card"]["link"].endswith(f"&p={elder.id}") and "孙奶奶" in by_son["card"]["title"]


@pytest.mark.parametrize(("changes", "says"), [({"dose_unit": "颗"}, "用量单位"), ({"times_per_day": 9}, "一天几次"),
                                               ({"timing": "早上"}, "什么时候吃")])  # fmt: skip
async def test_add_invalid(backend, home, changes, says):
    err = assert_error(await call(server, "add_medication", {**ADD, **changes}, identity=identity(home["elder"])),
                       "invalid_argument")  # fmt: skip
    assert says in err["message"]


async def test_add_needs_consent_and_access(backend, home):
    assert_error(await call(server, "add_medication", ADD, identity=identity(home["son"])), "not_agreed")
    assert_error(
        await call(server, "add_medication", {**ADD, "person_id": home["elder"].id}, identity=identity(home["other"])),
        "not_found",
    )


def test_descriptions_match_rules():
    from app.rules.medication import DOSE_UNITS, TIMINGS

    props = server._tool_manager.get_tool("add_medication").parameters["properties"]
    units = props["dose_unit"]["description"].split("：", 1)[1].split("；")[0].split("、")
    assert units == list(DOSE_UNITS)
    for key, label in TIMINGS.items():
        if key:
            assert f"{key} {label}" in props["timing"]["description"]


async def test_eval_tools_same_as_real(backend):
    """对话评测（A5-39）里的模拟工具和真工具名字、说明、参数一模一样，评测才算数。"""
    from mcp import Client

    from app.agent import medication_dialog

    async def schemas(srv):
        async with Client(srv) as client:
            return {t.name: (t.description, t.input_schema) for t in (await client.list_tools()).tools}

    fake = medication_dialog.eval_server(medication_dialog.load_fixture()["scenario"]["default"], [])
    assert await schemas(fake) == await schemas(server)
