"""hys-identity 契约测试（A3-17～A3-19，D-128）：get_current_resident 已绑定 / 没绑定、list_my_houses 当前这套在前、
没绑定（会话里没有居民、台账里没绑定、换了房）返回 not_bound 和引导文案、没经网关直接报错。"""

import pytest
from sqlalchemy import select

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_identity.server import server

pytestmark = pytest.mark.anyio


def identity(user_id, household_id) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-identity", user_id=user_id, household_id=household_id)


def first(backend, activated: bool):
    from app.models.houses import Resident

    return backend.db.scalars(select(Resident).where(Resident.activated.is_(activated)).order_by(Resident.id)).first()


async def test_current_resident_bound(backend):
    me = first(backend, True)
    data = assert_ok(await call(server, "get_current_resident", {}, identity=identity(me.id, me.house_id)))
    assert data["bound"] is True
    assert (data["name"], data["phone_tail"], data["relation"]) == (me.name, me.phone[-4:], me.relation)
    assert data["house"]["id"] == me.house_id and data["house"]["address"] == me.house.label
    assert data["house_count"] >= 1
    assert me.phone not in str(data)  # 手机号只给后四位


async def test_current_resident_not_bound(backend):
    from app.rules import resident as rules

    for who in [identity(None, None), identity(first(backend, False).id, first(backend, False).house_id)]:
        data = assert_ok(await call(server, "get_current_resident", {}, identity=who))
        assert data == {"bound": False, "message": rules.NOT_BOUND_TEXT, "link": rules.BIND_PATH}


async def test_list_my_houses(backend):
    from app.models.houses import House, Resident

    me = first(backend, True)
    other = backend.db.scalars(select(House).where(House.id != me.house_id).order_by(House.id)).first()
    backend.db.add(Resident(house_id=other.id, name=me.name, phone=me.phone, relation="租户", activated=True))
    backend.db.commit()
    data = assert_ok(await call(server, "list_my_houses", {}, identity=identity(me.id, me.house_id)))
    houses = data["houses"]
    assert houses[0]["id"] == me.house_id and houses[0]["current"] is True
    assert {"id": other.id, "relation": "租户", "current": False}.items() <= next(
        h for h in houses if h["id"] == other.id
    ).items()
    assert set(houses[0]) == {"id", "building", "unit", "room", "address", "relation", "current"}


async def test_list_my_houses_not_bound(backend):
    from app.rules import resident as rules

    me = first(backend, True)
    stale = identity(me.id, me.house_id + 100000)  # 换了房：令牌里的房屋已经不是他绑定的
    for who in [identity(None, None), identity(first(backend, False).id, first(backend, False).house_id), stale]:
        err = assert_error(await call(server, "list_my_houses", {}, identity=who), "not_bound")
        assert err["message"] == rules.NOT_BOUND_TEXT


async def test_needs_gateway(backend):
    r = await call(server, "get_current_resident", {}, identity=None)
    assert r.is_error
