"""hys-shop 契约测试（B4-50，docs/mcp-tools/shop.md）：店长、店员各能查什么，没有商户身份、参数不对、经网关带商户令牌。

前几类直接调服务（像网关一样带身份，`hys.testing.call`）；最后一类真起网关和服务，带商户令牌经网关调，
确认网关把商户账号注入了上下文、参数里伪造的 merchant_user_id 被丢掉（D-216）。
"""

from collections.abc import Iterator

import httpx
import pytest
from sqlalchemy import select

from gateway import server as gateway
from hys.identity import Identity
from hys.testing import assert_error, assert_ok, call, connect, serve
from hys_shop.server import server

pytestmark = pytest.mark.anyio

OWNER_ONLY = ("product_ranking", "restock_advice", "staffing_advice")
# 运营端「服务分发」停发的商户端服务（D-139）：中台调工具前问运营端，这里假一个运营端，默认全开
MENU_OFF: set[str] = set()
MERCHANT_KEYS = (
    "marketing",
    "coupons",
    "orders",
    "reviews",
    "booking",
    "analysis",
    "biz_report",
    "restock",
    "staffing",
)


@pytest.fixture(autouse=True)
def operator_menu(backend, monkeypatch):
    from app.services import operator

    def fake(request: httpx.Request) -> httpx.Response:
        if request.url.path != "/api/open/menu":
            raise httpx.ConnectError("测试里没有运营端", request=request)
        items = [{"key": k, "on": k not in MENU_OFF} for k in MERCHANT_KEYS]
        return httpx.Response(200, json={"app": "merchant", "community": "澍园小区", "items": items})

    monkeypatch.setattr(operator, "TRANSPORT", httpx.MockTransport(fake))
    yield
    MENU_OFF.clear()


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


# ---- 评价、商品、写草稿（D-217）----

WRITE_TOOLS = ("draft_review_reply", "draft_marketing", "revise_marketing", "draft_staff_notice")


def a_review(backend, owner):
    from app.models.shop import ShopReview

    ids = [s.id for s in owner.merchant.stores]
    return backend.db.scalars(select(ShopReview).where(ShopReview.store_id.in_(ids)).order_by(ShopReview.id)).first()


async def test_reviews_and_goods(backend):
    owner, clerk = account(backend, "13900000201"), account(backend, "13900000202")
    data = assert_ok(await call(server, "list_reviews", {"stars_max": 3}, identity=who(owner)))
    assert data["items"] and all(r["stars"] <= 3 for r in data["items"])
    assert {"count", "avg", "low", "low_unreplied"} <= set(data["summary"])
    mine = assert_ok(await call(server, "list_reviews", identity=who(clerk)))
    assert {r["store_id"] for r in mine["items"]} == {clerk.store_id}
    goods = assert_ok(await call(server, "product_info", {"keyword": "莲藕"}, identity=who(owner)))
    assert goods and all("莲藕" in g["name"] for g in goods)
    assert {g["store_id"] for g in assert_ok(await call(server, "product_info", identity=who(clerk)))} == {
        clerk.store_id
    }


async def test_drafts(backend):
    from app.models.marketing import MarketingContent

    owner, clerk = account(backend, "13900000201"), account(backend, "13900000202")
    review = a_review(backend, owner)
    args = {"review_id": review.id, "text": "抱歉，下次注意。", "idempotency_key": "t1"}
    data = assert_ok(await call(server, "draft_review_reply", args, identity=who(owner)))
    assert data["kind"] == "review_reply" and data["review"]["draft"] == "抱歉，下次注意。"
    other = account(backend, "13900000101")
    assert_error(await call(server, "draft_review_reply", args, identity=who(other)), "not_found")
    # 到店买单的评价（D-224）：早餐铺入驻了，附近店铺页的评价带 source=nearby 拟回复
    near = next(
        r
        for r in assert_ok(await call(server, "list_reviews", identity=who(other)))["items"]
        if r["source"] == "nearby"
    )
    na = {"review_id": near["id"], "source": "nearby", "text": "谢谢您常来。", "idempotency_key": "t1n"}
    data = assert_ok(await call(server, "draft_review_reply", na, identity=who(other)))
    assert data["kind"] == "nearby_review_reply" and data["review"]["source_name"] == "到店买单"
    assert_error(await call(server, "draft_review_reply", na, identity=who(owner)), "not_found")

    notice = {"text": "东门店今天莲藕多备 10 斤", "store_id": clerk.store_id, "idempotency_key": "t2"}
    n = assert_ok(await call(server, "draft_staff_notice", notice, identity=who(owner)))
    assert n["kind"] == "notice" and n["status"] == "draft" and n["to"]
    fix = {**notice, "text": "东门店今天莲藕多备 20 斤", "notice_id": n["id"], "idempotency_key": "t3"}
    assert assert_ok(await call(server, "draft_staff_notice", fix, identity=who(owner)))["id"] == n["id"]

    draft = MarketingContent(merchant_id=owner.merchant_id, channel="moments", body="莲藕到了", created_by=owner.id)
    backend.db.add(draft)
    backend.db.commit()
    rev = {"content_id": draft.id, "text": "莲藕到了，9.9 元一斤。", "idempotency_key": "t4"}
    assert assert_ok(await call(server, "revise_marketing", rev, identity=who(owner)))["body"] == rev["text"]
    bad = {"channel": "weibo", "promo": "莲藕到货", "idempotency_key": "t5"}
    assert_error(await call(server, "draft_marketing", bad, identity=who(owner)), "invalid_argument")
    # 契约测试不配模型密钥：写文案的服务不能用，照实返回 unavailable，不假装写好了
    ok_args = {**bad, "channel": "moments", "products": ["洪湖莲藕"]}
    assert_error(await call(server, "draft_marketing", ok_args, identity=who(owner)), "unavailable")

    for tool, a in [("draft_review_reply", args), ("draft_staff_notice", notice), ("revise_marketing", rev)]:
        assert_error(await call(server, tool, a, identity=who(clerk)), "forbidden")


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
        for n in ("my_stores", "sales_summary", "today_orders", *OWNER_ONLY, "list_reviews", "product_info")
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


async def test_coupons_booking_and_menu(backend, monkeypatch):
    """D-225：优惠券、今天的预约排号，店长、店员都能查（店员只有自己门店的）；运营端停发了就 forbidden（D-139）。"""
    owner, clerk = account(backend, "13900000201"), account(backend, "13900000202")
    coupons = assert_ok(await call(server, "list_coupons", identity=who(owner)))
    assert "items" in coupons and all("total" in c and "claimed" in c for c in coupons["items"])
    mine = assert_ok(await call(server, "list_coupons", identity=who(clerk)))
    assert all(c["store_id"] in (None, clerk.store_id) for c in mine["items"])
    booking = assert_ok(await call(server, "booking_today", identity=who(owner)))
    assert len(booking["stores"]) == 2 and {"setting", "queue", "bookings"} <= set(booking["stores"][0])
    only = assert_ok(await call(server, "booking_today", identity=who(clerk)))
    assert [s["store_id"] for s in only["stores"]] == [clerk.store_id]

    MENU_OFF.update({"coupons", "booking", "orders"})
    for tool in ("list_coupons", "booking_today", "today_orders"):
        got = assert_error(await call(server, tool, identity=who(owner)), "forbidden")
        assert got["message"] == "这个功能社区还没开通"
    assert_ok(await call(server, "sales_summary", identity=who(owner)))  # 别的照常

    from app.services import operator

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("连不上", request=request)

    monkeypatch.setattr(operator, "TRANSPORT", httpx.MockTransport(down))
    assert_error(await call(server, "list_reviews", identity=who(owner)), "unavailable")  # 运营端连不上不当成全开


async def test_today_orders_by_store(backend):
    """D-225：今天的订单能按门店查；两家门店的单数加起来等于全部门店的，不拿合计说成一家的。"""
    owner = account(backend, "13900000201")
    whole = assert_ok(await call(server, "today_orders", identity=who(owner)))
    parts = [
        assert_ok(await call(server, "today_orders", {"store_id": s.id}, identity=who(owner)))
        for s in owner.merchant.stores
    ]
    assert sum(p["stats"]["orders"] for p in parts) == whole["stats"]["orders"]
    other = account(backend, "13900000101").merchant.stores[0].id
    assert_error(await call(server, "today_orders", {"store_id": other}, identity=who(owner)), "not_found")
