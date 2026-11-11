"""hys-life 契约测试（B3-42）：查服务、比价、预约草稿（不下单）、各种错误码、没绑定房屋。

中台跑在进程内（conftest 的 backend）；运营端用 httpx.MockTransport 假一个，规则本身由 operator/backend/tests 测。
"""

import httpx
import pytest

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_life.server import server

pytestmark = pytest.mark.anyio

ITEMS = [
    {"service": "日常保洁 3 小时", "category": "家政保洁", "price": 150, "minutes": 180, "available": True,
     "rating": 4.8, "providers": [{"name": "安家家政", "rating": 4.8}], "offer": None},
    {"service": "开锁上门", "category": "开锁换锁", "price": 60, "minutes": 30, "available": False,
     "rating": None, "providers": [], "offer": None},
]  # fmt: skip
sent: list[httpx.Request] = []


def fake(request: httpx.Request) -> httpx.Response:
    sent.append(request)
    path = request.url.path
    if path == "/api/open/catalog":
        return httpx.Response(200, json={"categories": ["家政保洁", "开锁换锁"], "items": ITEMS})
    if path == "/api/open/compare":
        if request.url.params["category"] == "乱写":
            return httpx.Response(404, json={"detail": "没有「乱写」这个品类"})
        return httpx.Response(200, json={"category": "家政保洁", "services": [], "providers": [{"name": "安家家政"}]})
    if path == "/api/open/slots":
        day = request.url.params["day"]
        slots = [{"hour": h, "left": 0 if h == 9 else 2, "ok": h != 9, "reason": ""} for h in range(8, 21)]
        return httpx.Response(200, json={"day": day, "slots": slots})
    return httpx.Response(404, json={"detail": "没有"})


@pytest.fixture
def resident(backend) -> Identity:
    """已激活的居民（没激活的约不了生活服务）"""
    from sqlalchemy import select

    from app.models.houses import Resident

    r = backend.db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).first()
    return Identity(agent="contract-test", trace_id="trace-life", user_id=r.id, household_id=r.house_id)


@pytest.fixture(autouse=True)
def operator(backend, monkeypatch):
    from app.services import operator as op

    monkeypatch.setattr(op, "TRANSPORT", httpx.MockTransport(fake))
    sent.clear()


async def test_list_services(resident):
    data = assert_ok(await call(server, "list_life_services", {"sort": "rating"}, identity=resident))
    assert [i["service"] for i in data["items"]] == ["日常保洁 3 小时", "开锁上门"]
    assert sent[-1].url.params["resident_id"] == str(resident.user_id) and sent[-1].url.params["sort"] == "rating"
    data = assert_ok(await call(server, "list_life_services", {"category": "家政保洁"}, identity=resident))
    assert [i["category"] for i in data["items"]] == ["家政保洁"]
    assert_error(await call(server, "list_life_services", {"category": "乱写"}, identity=resident), "invalid_argument")


async def test_compare(resident):
    data = assert_ok(await call(server, "compare_life_services", {"category": "家政保洁"}, identity=resident))
    assert data["providers"][0]["name"] == "安家家政"
    assert_error(await call(server, "compare_life_services", {"category": "乱写"}, identity=resident), "not_available")


async def test_draft_does_not_book(resident):
    args = {"service": "日常保洁 3 小时", "appointment_at": "2030-01-02T10:00:00+08:00"}
    data = assert_ok(await call(server, "draft_life_booking", args, identity=resident))
    assert data["pay"] == 150 and data["link"].startswith("/r/s/life/book?")
    assert all(r.method == "GET" for r in sent)  # 只查不下单
    full = {**args, "appointment_at": "2030-01-02T09:00:00+08:00"}
    assert_error(await call(server, "draft_life_booking", full, identity=resident), "slot_full")
    off = {"service": "开锁上门", "appointment_at": "2030-01-02T10:00:00+08:00"}
    assert_error(await call(server, "draft_life_booking", off, identity=resident), "not_available")
    bad = {**args, "appointment_at": "明天上午"}
    assert_error(await call(server, "draft_life_booking", bad, identity=resident), "invalid_argument")
    naive = {**args, "appointment_at": "2030-01-02T10:00:00"}
    assert_error(await call(server, "draft_life_booking", naive, identity=resident), "invalid_argument")


async def test_operator_down(resident, monkeypatch):
    from app.services import operator as op

    def down(request):
        raise httpx.ConnectError("连接被拒绝", request=request)

    monkeypatch.setattr(op, "TRANSPORT", httpx.MockTransport(down))
    assert_error(await call(server, "list_life_services", {}, identity=resident), "operator_down")


async def test_not_bound(backend):
    nobody = Identity(agent="contract-test", trace_id="t", user_id=None, household_id=None)
    for tool, args in [
        ("list_life_services", {}),
        ("compare_life_services", {"category": "家政保洁"}),
        ("draft_life_booking", {"service": "x", "appointment_at": "2030-01-02T10:00:00+08:00"}),
    ]:
        assert_error(await call(server, tool, args, identity=nobody), "not_bound")
