"""hys-policy 契约测试（B3-47）：search_policy 查上架的居民政策、match_policy 按网关注入的居民授权信息比对。

测试库由 conftest 的 backend 夹具起，演示数据里首批居民政策已上架（seed/policy.py）。
"""

import pytest
from sqlalchemy import select

from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call
from hys_policy.server import server

pytestmark = pytest.mark.anyio


def identity(resident_id: int | None, house_id: int | None = None) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-policy", user_id=resident_id, household_id=house_id)


def activated(backend, index: int = 0):
    """第 index 个还没授权过任何信息的已激活居民：演示数据给一部分居民授了权（seed/policy.py），
    别的域的演示数据又会激活新居民，按全部已激活居民的序号取会撞上已经授过权的人。"""
    from app.models.houses import Resident
    from app.models.policy import PolicyConsent

    blank = select(Resident).where(Resident.activated, Resident.id.not_in(select(PolicyConsent.resident_id)))
    return backend.db.scalars(blank.order_by(Resident.id)).all()[index]


def grant(backend, resident, values: dict[str, str]) -> None:
    from app.services import policy

    for name, value in values.items():
        policy.grant(backend.db, resident, name, value)
    backend.db.commit()


# ---- search_policy ----


async def test_search_finds_policy_with_fields(backend):
    data = assert_ok(await call(server, "search_policy", {"query": "80岁老人高龄津贴"}, identity=identity(None)))
    assert data and data[0]["code"] == "R0001"
    assert {"code", "name", "eligibility", "benefit", "materials", "channels", "url"} <= set(data[0])
    assert len(data) <= 5


async def test_search_by_topic(backend):
    data = assert_ok(await call(server, "search_policy", {"query": "提取", "topic": "公积金"}, identity=identity(None)))
    assert data and all(p["topic"] == "公积金" for p in data)


async def test_search_nothing_found(backend):
    assert assert_ok(await call(server, "search_policy", {"query": "宠物绝育补贴"}, identity=identity(None))) == []


async def test_search_bad_topic(backend):
    err = assert_error(
        await call(server, "search_policy", {"query": "补贴", "topic": "旅游"}, identity=identity(None)),
        "invalid_argument",
    )
    assert "主题只能是" in err["message"]


async def test_search_only_published(backend):
    """企业政策、待核对的不出来。"""
    data = assert_ok(await call(server, "search_policy", {"query": "高新技术企业认定"}, identity=identity(None)))
    assert all(p["code"].startswith("R") for p in data)


# ---- match_policy ----


async def test_match_one_policy_for_current_resident(backend):
    r = activated(backend, 20)
    grant(backend, r, {"年龄": "1940-01", "户籍": "汉阳区"})
    data = assert_ok(await call(server, "match_policy", {"code": "R0001"}, identity=identity(r.id, r.house_id)))
    assert set(data["authorized"]) >= {"年龄", "户籍"}
    item = data["items"][0]
    assert (item["code"], item["result"]) == ("R0001", "符合")
    assert [row["result"] for row in item["rows"]] == ["满足", "满足"]


async def test_match_all_lists_recommended(backend):
    r = activated(backend, 21)
    grant(backend, r, {"年龄": "1945-02"})
    data = assert_ok(await call(server, "match_policy", {}, identity=identity(r.id, r.house_id)))
    results = {i["code"]: i["result"] for i in data["items"]}
    assert results["R0011"] == "符合"  # 65 岁以上免费乘车只看年龄
    assert (
        results["R0001"] == "可能符合" and "户籍" in next(i for i in data["items"] if i["code"] == "R0001")["missing"]
    )
    assert set(results.values()) <= {"符合", "可能符合", "缺信息"}


async def test_match_without_consent(backend):
    r = activated(backend, 22)
    data = assert_ok(await call(server, "match_policy", {"code": "R0011"}, identity=identity(r.id, r.house_id)))
    assert data["authorized"] == [] and data["items"][0]["result"] == "缺信息"


async def test_match_unknown_code(backend):
    r = activated(backend, 20)
    assert_error(
        await call(server, "match_policy", {"code": "E0001"}, identity=identity(r.id, r.house_id)), "not_found"
    )


async def test_match_needs_resident(backend):
    assert_error(await call(server, "match_policy", {}, identity=identity(None)), "not_bound")
    from app.models.houses import Resident

    unbound = backend.db.scalars(select(Resident).where(Resident.activated.is_(False))).first()
    assert_error(await call(server, "match_policy", {}, identity=identity(unbound.id, unbound.house_id)), "not_bound")


async def test_without_gateway_is_error(backend):
    result = await call(server, "match_policy", {}, identity=None)
    assert result.is_error


async def test_eval_tools_match_server(backend):
    """评测脚本（app.agent.policy eval）自带的两个工具，参数和说明要和这里的真工具一致。"""
    from mcp import Client

    from app.agent.policy import eval_server

    async def specs(srv):
        async with Client(srv) as client:
            return {t.name: (t.description, t.input_schema["properties"]) for t in (await client.list_tools()).tools}

    real = await specs(server)
    fake = await specs(eval_server({"id": "T"}, [], "kw", []))
    assert set(fake) == set(real)
    for name, (desc, props) in real.items():
        assert fake[name][0] == desc, name
        assert {k: v.get("description") for k, v in fake[name][1].items()} == {
            k: v.get("description") for k, v in props.items()
        }, name
