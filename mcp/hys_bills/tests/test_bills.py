"""hys-bills 契约测试（A3-55）：查本户账单成功（待缴合计、每笔一句话、服务卡）、只看待缴 / 已缴、
别人家的账单查不到、没登录绑定、参数不对。"""

import itertools
from datetime import date

import pytest

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_bills.server import server

pytestmark = pytest.mark.anyio
_n = itertools.count()


def identity(r) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-bills", user_id=r.id, household_id=r.house_id)


@pytest.fixture
def home(backend):
    """我家两笔待缴（一笔前台交过一部分）、一笔前台已缴；邻居家一笔待缴。"""
    from app.models.bills import Bill
    from app.models.houses import Building, House, Resident

    db = backend.db
    n = next(_n)
    b = Building(name=f"缴费契约楼{n}")
    db.add(b)
    db.flush()
    h1, h2 = House(building=b, unit="1", room="0101"), House(building=b, unit="1", room="0102")
    db.add_all([h1, h2])
    db.flush()
    me = Resident(house=h1, name="缴费租户", phone=f"1986666{n:02d}01", relation="租户", activated=True)
    other = Resident(house=h2, name="缴费邻居", phone=f"1986666{n:02d}02", relation="业主", activated=True)
    db.add_all([
        me,
        other,
        Bill(house_id=h1.id, fee_type="物业服务费", period_start=date(2026, 10, 1), period_end=date(2026, 12, 1),
             amount_fen=48384, counter_paid_fen=20000, due_date=date(2026, 11, 30), calc="89.6㎡ × 1.80 元/㎡·月 × 3 个月"),
        Bill(house_id=h1.id, fee_type="公摊水电", period_start=date(2026, 10, 1), period_end=date(2026, 10, 1),
             amount_fen=2356, due_date=date(2026, 11, 15)),
        Bill(house_id=h1.id, fee_type="公摊水电", period_start=date(2026, 9, 1), period_end=date(2026, 9, 1),
             amount_fen=3100, counter_paid_fen=3100, due_date=date(2026, 10, 15), status="paid", paid_via="counter"),
        Bill(house_id=h2.id, fee_type="公摊水电", period_start=date(2026, 10, 1), period_end=date(2026, 10, 1),
             amount_fen=9999, due_date=date(2026, 11, 15)),
    ])  # fmt: skip
    db.commit()
    return {"me": me, "other": other}


async def test_query_bills(backend, home):
    data = assert_ok(await call(server, "query_bills", {}, identity=identity(home["me"])))
    assert data["unpaid_count"] == 2 and data["unpaid_fen"] == 28384 + 2356 and data["unpaid_yuan"] == "307.40"
    assert data["next_due"] == "2026-11-15"
    assert [u["text"] for u in data["unpaid"]] == [
        "公摊水电 2026年10月 待缴 23.56 元（11 月 15 日前）",
        "物业服务费 2026年10–12月 待缴 283.84 元（11 月 30 日前）",
    ]
    assert data["unpaid"][1]["calc"].startswith("89.6㎡")
    assert [p["text"] for p in data["recent_paid"]] == ["公摊水电 2026年9月 已缴（前台）"]
    assert data["card"]["type"] == "service" and data["card"]["link"] == "/s/bills/"
    assert "9999" not in str(data) and "99.99" not in str(data), "邻居家的查不到"


async def test_query_bills_by_status(backend, home):
    paid = assert_ok(await call(server, "query_bills", {"status": "paid"}, identity=identity(home["me"])))
    assert paid["unpaid"] == [] and len(paid["recent_paid"]) == 1 and paid["unpaid_count"] == 2
    unpaid = assert_ok(await call(server, "query_bills", {"status": "unpaid"}, identity=identity(home["me"])))
    assert len(unpaid["unpaid"]) == 2 and unpaid["recent_paid"] == []


async def test_query_bills_errors(backend, home):
    assert_error(
        await call(server, "query_bills", {"status": "owed"}, identity=identity(home["me"])), "invalid_argument"
    )
    nobody = Identity(agent="contract-test", trace_id="trace-bills")
    assert_error(await call(server, "query_bills", {}, identity=nobody), "not_bound")
