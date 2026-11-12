"""hys-shop 契约测试（B4-50，docs/mcp-tools/shop.md）：店长、店员各能查什么，没有商户身份、参数不对、经网关带商户令牌。

前几类直接调服务（像网关一样带身份，`hys.testing.call`）；最后一类真起网关和服务，带商户令牌经网关调，
确认网关把商户账号注入了上下文、参数里伪造的 merchant_user_id 被丢掉（D-216）。
"""

from collections.abc import Iterator

import pytest
from sqlalchemy import select

from gateway import server as gateway
from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call, connect, serve
from hys_shop.server import server

pytestmark = pytest.mark.anyio

OWNER_ONLY = ("product_ranking", "restock_advice", "staffing_advice")


def account(backend, phone: str):
    from app.models.merchant import MerchantUser

    return backend.db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))


def who(user) -> Identity:
    return Identity(agent="contract-test", trace_id="trace-shop", merchant_user_id=user.id)


async def test_owner_sees_all_stores(backend):
    owner = account(backend, "13900000201")  # 鲜多多：东门店、南门店
    data = assert_ok(await call(server, "my_stores", identity=who(owner)))
    assert data["role"] == "owner" and len(data["stores"]) == 2
    report = assert_ok(await call(server, "sales_summary", {"kind": "week"}, identity=who(owner)))
    assert report["kind"] == "week" and {s["name"] for s in report["stores"]} == {s["name"] for s in data["stores"]}
    assert report["revenue_fen"] == sum(s["revenue_fen"] for s in report["stores"])
    for tool in OWNER_ONLY:
        assert_ok(await call(server, tool, identity=who(owner)))


async def test_clerk_only_own_store_report(backend):
    clerk = account(backend, "13900000202")
    data = assert_ok(await call(server, "my_stores", identity=who(clerk)))
    assert data["role"] == "clerk" and [s["id"] for s in data["stores"]] == [clerk.store_id]
    report = assert_ok(await call(server, "sales_summary", identity=who(clerk)))
    assert report["stores"] == []  # 只有一家门店，不分门店列
    assert_ok(await call(server, "today_orders", identity=who(clerk)))
    for tool in OWNER_ONLY:
        assert_error(await call(server, tool, identity=who(clerk)), "forbidden")
    other = next(s.id for s in clerk.merchant.stores if s.id != clerk.store_id)
    assert_error(await call(server, "sales_summary", {"store_id": other}, identity=who(clerk)), "not_found")


async def test_other_merchant_store_not_found(backend):
    owner = account(backend, "13900000101")
    other = account(backend, "13900000201").merchant.stores[0].id
    assert_error(await call(server, "sales_summary", {"store_id": other}, identity=who(owner)), "not_found")
    assert_error(await call(server, "restock_advice", {"store_id": other}, identity=who(owner)), "not_found")


async def test_without_merchant_is_error(backend, resident):
    assert_error(await call(server, "sales_summary", identity=resident), "no_merchant")
    result = await call(server, "sales_summary", identity=None)  # 没经网关：工具直接报错，不按空身份查
    assert result.is_error and "只能经网关调用" in result.content[0].text


async def test_bad_arguments(backend):
    owner = account(backend, "13900000101")
    assert_error(await call(server, "sales_summary", {"kind": "year"}, identity=who(owner)), "invalid_argument")
    assert_error(await call(server, "sales_summary", {"day": "昨天"}, identity=who(owner)), "invalid_argument")


async def test_report_shape(backend):
    owner = account(backend, "13900000101")
    data = assert_ok(await call(server, "sales_summary", {"kind": "day"}, identity=who(owner)))
    assert {"revenue_fen", "orders", "avg_fen", "shop", "pos", "compare", "top", "trend", "advice", "text"} <= set(data)
    assert [c["label"] for c in data["compare"]] == ["比前一天", "比上周同一天"]
    assert len(data["top"]) <= 5


# ---- 经网关：商户令牌注入商户账号（D-216）----


@pytest.fixture
def gateway_url(backend) -> Iterator[str]:
    from app.models.audit import McpService

    base, shop_srv, shop_thread = serve(server.streamable_http_app())
    row = backend.db.scalar(select(McpService).where(McpService.name == "hys-shop"))
    if row is None:
        row = McpService(name="hys-shop", title="AI 店长", url="", owner="B")
        backend.db.add(row)
    row.url, row.enabled = f"{base}/mcp", True
    row.tool_specs = [
        {"name": n, "title": n, "description": "", "risk": "read", "params": []}
        for n in ("my_stores", "sales_summary", "today_orders", *OWNER_ONLY)
    ]
    backend.db.commit()
    gw, gw_srv, gw_thread = serve(gateway.create_app())
    yield f"{gw}/mcp"
    for srv, thread in [(gw_srv, gw_thread), (shop_srv, shop_thread)]:
        srv.should_exit = True
        thread.join(10)


async def test_gateway_injects_merchant(backend, gateway_url):
    from app.security import create_merchant_token
    from app.services.audit import issue_client

    clerk = account(backend, "13900000202")
    owner = account(backend, "13900000101")
    token = issue_client(backend.db, "AI 店长测试", ["hys-shop"])
    async with connect(gateway_url, token, merchant_token=create_merchant_token(clerk.id)) as client:
        data = assert_ok(await client.call_tool("my_stores", {}))
        assert data["role"] == "clerk"
        # 参数里伪造别的商户账号：网关丢掉，查的还是令牌里的店员
        forged = assert_ok(await client.call_tool("my_stores", {"merchant_user_id": owner.id}))
        assert forged == data
        assert_error(await client.call_tool("restock_advice", {}), "forbidden")
    async with connect(gateway_url, token) as client:  # 没带商户令牌
        assert_error(await client.call_tool("my_stores", {}), "no_merchant")


# ---- 评测脚本的模拟工具要和真工具一模一样（模型看到的参数说明相同，评测才算数）----


async def test_eval_tools_same_as_real(backend):
    from mcp import Client

    from app.agent import shop_eval

    async def schemas(srv):
        async with Client(srv) as client:
            return {t.name: (t.description, t.input_schema) for t in (await client.list_tools()).tools}

    fake = shop_eval.server_for({}, shop_eval.load_data(), [])
    assert await schemas(fake) == await schemas(server)
