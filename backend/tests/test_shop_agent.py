"""AI 店长连着办事（D-217）：评价（居民评、商户回复）、店内通知、给 hys_shop 的内部接口、对话存中台接着说。"""

import json
from contextlib import asynccontextmanager
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from mcp import Client
from mcp.server.mcpserver import MCPServer
from sqlalchemy import select
from test_agent import FakeModel, tool_call

from app import config
from app.agent.definition import AgentDef
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.marketing import MarketingContent
from app.models.merchant import MerchantStore, MerchantUser
from app.models.notify import NotifyMessage
from app.models.shop import ShopChat, ShopOrder, ShopReview
from app.routers import shop as shop_router
from app.rules.shop import CHAT_KEEP_TURNS, LOW_STARS
from app.security import create_merchant_token, create_resident_token
from app.services import marketing, shop_agent, shop_review
from app.timeutil import utcnow

FRESH = "鲜多多生鲜（东门店）"
OWNER, CLERK, OTHER_OWNER = "13900000201", "13900000202", "13900000101"  # 鲜多多店长、东门店店员；早餐铺店长


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def user(phone: str) -> MerchantUser:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        db.expunge(u)
        return u


def merchant(phone: str) -> dict[str, str]:
    return bearer(create_merchant_token(user(phone).id))


def store_id(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == name))


def done_order(minutes_ago: int = 60) -> tuple[int, dict[str, str]]:
    """东门店一单没评价过的已完成订单，完成时间改成 minutes_ago 分钟前；返回订单号和下单居民的令牌。"""
    with SessionLocal() as db:
        reviewed = select(ShopReview.order_id)
        o = db.scalars(
            select(ShopOrder)
            .where(ShopOrder.store_id == store_id(FRESH), ShopOrder.status == "done", ShopOrder.id.not_in(reviewed))
            .order_by(ShopOrder.id.desc())
        ).first()
        o.done_at = utcnow() - timedelta(minutes=minutes_ago)
        db.commit()
        r = db.get(Resident, o.resident_id)
        return o.id, bearer(create_resident_token(r.id, r.house_id))


def test_resident_reviews_order(c):
    oid, h = done_order()
    o = c.get(f"/api/resident/shops/orders/{oid}", headers=h).json()
    assert o["can_review"] and o["review"] is None
    assert c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 6}, headers=h).status_code == 400
    r = c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 2, "text": " 菜不新鲜 "}, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["review"]["text"] == "菜不新鲜" and not r.json()["can_review"]
    again = c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 5}, headers=h)
    assert again.status_code == 409
    store = c.get(f"/api/resident/shops/{store_id(FRESH)}", headers=h).json()
    assert store["rating"]["count"] >= 1 and 1 <= store["rating"]["avg"] <= 5
    assert any(x["text"] == "菜不新鲜" for x in store["reviews"])
    assert all("who" not in x for x in store["reviews"])  # 店铺页不带是谁写的


def test_review_window(c):
    oid, h = done_order(minutes_ago=8 * 24 * 60)
    assert not c.get(f"/api/resident/shops/orders/{oid}", headers=h).json()["can_review"]
    assert c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 4}, headers=h).status_code == 409


def test_merchant_reviews_and_reply(c):
    oid, h = done_order()
    c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 1, "text": "等太久"}, headers=h)
    data = c.get(f"/api/merchant/shop/reviews?stars_max={LOW_STARS}&unreplied=true", headers=merchant(OWNER)).json()
    mine = next(x for x in data["items"] if x["text"] == "等太久")
    assert mine["low"] and mine["reply"] == "" and "尾号" not in mine["who"]
    assert data["summary"]["low_unreplied"] >= 1
    clerk = c.get("/api/merchant/shop/reviews", headers=merchant(CLERK)).json()
    assert {x["store"] for x in clerk["items"]} == {FRESH}  # 店员只看自己门店的
    url = f"/api/merchant/shop/reviews/shop/{mine['id']}/reply"
    assert c.post(url, json={"text": "抱歉"}, headers=merchant(CLERK)).status_code == 403
    assert c.post(url, json={"text": "抱歉"}, headers=merchant(OTHER_OWNER)).status_code == 404
    assert c.post(url, json={"text": " "}, headers=merchant(OWNER)).status_code == 400
    r = c.post(url, json={"text": "实在抱歉，下次给您先做。"}, headers=merchant(OWNER)).json()
    assert r["reply"] == "实在抱歉，下次给您先做。" and r["reply_at"]
    seen = c.get(f"/api/resident/shops/orders/{oid}", headers=h).json()["review"]
    assert seen["reply"] == "实在抱歉，下次给您先做。"


def test_internal_review_draft(c):
    oid, h = done_order()
    rid = c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 3, "text": "一般"}, headers=h).json()
    rid = rid["review"]["id"]
    owner, clerk = user(OWNER), user(CLERK)
    url = f"/api/internal/shop/reviews/shop/{rid}/draft"
    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    r = c.post(url, json={"merchant_user_id": clerk.id, "text": "抱歉"}, headers=svc)
    assert r.status_code == 403
    r = c.post(url, json={"merchant_user_id": owner.id, "text": "抱歉，我们改。"}, headers=svc).json()
    assert r["kind"] == "review_reply" and r["id"] == rid and r["review"]["draft"] == "抱歉，我们改。"
    r = c.post(url, json={"merchant_user_id": owner.id, "text": "非常抱歉，我们马上改。"}, headers=svc).json()
    assert r["review"]["draft"] == "非常抱歉，我们马上改。"  # 再拟一次覆盖
    assert r["review"]["reply"] == ""  # 草稿不是回复，居民看不到
    other = user(OTHER_OWNER)
    assert c.post(url, json={"merchant_user_id": other.id, "text": "x"}, headers=svc).status_code == 404
    got = c.get(f"/api/internal/shop/reviews?merchant_user_id={clerk.id}&stars_max=3", headers=svc).json()
    assert got["items"] and all(x["stars"] <= 3 and x["store"] == FRESH for x in got["items"])


def test_internal_goods(c):
    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    owner, clerk = user(OWNER), user(CLERK)
    all_goods = c.get(f"/api/internal/shop/goods?merchant_user_id={owner.id}", headers=svc).json()
    assert {x["store"] for x in all_goods} == {FRESH, "鲜多多生鲜（南门店）"}
    some = c.get(f"/api/internal/shop/goods?merchant_user_id={owner.id}&keyword=莲藕", headers=svc).json()
    assert some and all("莲藕" in x["name"] for x in some)
    assert all({"price_fen", "on_sale", "stock", "sold_7d"} <= set(x) for x in some)
    mine = c.get(f"/api/internal/shop/goods?merchant_user_id={clerk.id}", headers=svc).json()
    assert {x["store"] for x in mine} == {FRESH}


def test_notices(c):
    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    owner, clerk = user(OWNER), user(CLERK)
    body = {"merchant_user_id": owner.id, "text": "今天莲藕多备 10 斤", "store_id": store_id(FRESH)}
    assert (
        c.post("/api/internal/shop/notices/draft", json={**body, "merchant_user_id": clerk.id}, headers=svc).status_code
        == 403
    )
    n = c.post("/api/internal/shop/notices/draft", json=body, headers=svc).json()
    assert n["kind"] == "notice" and n["status"] == "draft" and n["to"]
    n = c.post(
        "/api/internal/shop/notices/draft",
        json={**body, "text": "今天莲藕多备 20 斤", "notice_id": n["id"]},
        headers=svc,
    ).json()
    assert n["text"] == "今天莲藕多备 20 斤"
    assert not any(x["id"] == n["id"] for x in c.get("/api/merchant/shop/notices", headers=merchant(CLERK)).json())
    assert c.post(f"/api/merchant/shop/notices/{n['id']}/send", headers=merchant(CLERK)).status_code == 403
    sent = c.post(f"/api/merchant/shop/notices/{n['id']}/send", headers=merchant(OWNER)).json()
    assert sent["status"] == "sent" and sent["sent_at"]
    assert any(x["id"] == n["id"] for x in c.get("/api/merchant/shop/notices", headers=merchant(CLERK)).json())
    with SessionLocal() as db:
        sms = db.scalars(select(NotifyMessage).where(NotifyMessage.phone == CLERK, NotifyMessage.biz == "shop")).all()
    assert any(m.body == "今天莲藕多备 20 斤" and m.channel == "sms" and m.result == "logged" for m in sms)
    assert c.post(f"/api/merchant/shop/notices/{n['id']}/send", headers=merchant(OWNER)).status_code == 409
    again = {**body, "notice_id": n["id"]}
    assert c.post("/api/internal/shop/notices/draft", json=again, headers=svc).status_code == 409


def test_internal_marketing_draft(c, monkeypatch):
    seen = {}

    async def fake_generate(http, message, n=3, channel="moments"):
        seen["message"], seen["n"] = message, n
        return [marketing.draft("鲜多多到了洪湖莲藕，9.9 元一斤。\n提示：可以配一张莲藕的照片", channel)]

    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test")
    monkeypatch.setattr(marketing, "generate", fake_generate)
    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    owner = user(OWNER)
    body = {"merchant_user_id": owner.id, "channel": "moments", "promo": "莲藕到货", "products": ["洪湖莲藕"]}
    r = c.post("/api/internal/shop/marketing-draft", json=body, headers=svc)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["kind"] == "marketing" and d["status"] == "draft" and d["hint"] == "可以配一张莲藕的照片"
    assert seen["n"] == 1 and "洪湖莲藕" in seen["message"] and "莲藕到货" in seen["message"]
    bad = {**body, "products": ["不存在的菜"]}
    assert c.post("/api/internal/shop/marketing-draft", json=bad, headers=svc).status_code == 404
    rev = {"merchant_user_id": owner.id, "text": "莲藕到了，9.9 元一斤，东门、南门都有。"}
    r = c.post(f"/api/internal/shop/marketing/{d['id']}/revise", json=rev, headers=svc).json()
    assert r["body"] == rev["text"]
    with SessionLocal() as db:
        assert db.get(MarketingContent, d["id"]).body == rev["text"]


# ---------- 对话：存中台、接着说、草稿卡片 ----------

fake_tools = MCPServer("fake-shop")


@fake_tools.tool()
def list_reviews() -> dict:
    """差评。"""
    with SessionLocal() as db:
        ids = [r.id for r in shop_review.listing(db, [store_id(FRESH)], stars_max=LOW_STARS)]
    return {"ok": True, "data": {"items": [{"id": i} for i in ids]}}


@fake_tools.tool()
def draft_review_reply(review_id: int, text: str) -> dict:
    """写回复草稿：像真工具一样经中台写库。"""
    with SessionLocal() as db:
        r = db.get(ShopReview, review_id)
        shop_review.set_draft(r, text)
        db.commit()
    return {"ok": True, "data": {"kind": "review_reply", "id": review_id}}


AGENT = AgentDef(
    key="shop-manager", name="AI 店长", prompt="你是店长助手。", tools=("list_reviews", "draft_review_reply")
)


@pytest.fixture
def fake_chat(monkeypatch):
    @asynccontextmanager
    async def gateway(token="", merchant_token=""):
        async with Client(fake_tools) as client:
            yield client

    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test")
    monkeypatch.setattr(config, "SHOP_MANAGER_TOKEN", "test")
    monkeypatch.setattr(shop_router, "connect_gateway", gateway)
    monkeypatch.setattr(shop_router, "load_agent", lambda key: AGENT)

    def use(model: FakeModel) -> None:
        async def complete(http, messages, tools):
            return await model(messages, tools)

        monkeypatch.setattr(shop_router.llm, "complete", complete)

    return use


def test_chat_keeps_context_and_returns_drafts(c, fake_chat):
    oid, h = done_order()
    rid = c.post(f"/api/resident/shops/orders/{oid}/review", json={"stars": 2, "text": "坏了一个"}, headers=h).json()
    rid = rid["review"]["id"]
    first = FakeModel(
        tool_call("list_reviews", "{}"),
        tool_call("draft_review_reply", json.dumps({"review_id": rid, "text": "抱歉"}), "c2"),
        {"role": "assistant", "content": "差评回复写好了，看一下要不要发。"},
    )
    fake_chat(first)
    r = c.post("/api/merchant/shop/chat", json={"text": "差评帮我回一下"}, headers=merchant(OWNER))
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["text"] == "差评回复写好了，看一下要不要发。"
    assert out["steps"] == ["评价", "写评价回复"]
    [card] = out["drafts"]
    assert card["kind"] == "review_reply" and card["id"] == rid and card["review"]["draft"] == "抱歉"

    second = FakeModel(
        tool_call("draft_review_reply", json.dumps({"review_id": rid, "text": "非常抱歉，给您补一份。"})),
        {"role": "assistant", "content": "改客气了。"},
    )
    fake_chat(second)
    r = c.post(
        "/api/merchant/shop/chat",
        json={"text": "刚才那条回复得客气一点", "chat_id": out["chat_id"]},
        headers=merchant(OWNER),
    ).json()
    assert r["chat_id"] == out["chat_id"]
    messages = second.seen[0][0]
    # 模型看得到上一句查到的评价编号和写过的草稿（工具结果也存着），所以知道「刚才那条」是哪条
    assert any(m.get("role") == "tool" and f'"id": {rid}' in m["content"] for m in messages)
    assert messages[-1] == {"role": "user", "content": "刚才那条回复得客气一点"}
    assert r["drafts"][0]["review"]["draft"] == "非常抱歉，给您补一份。"

    # 别人接不上这段对话
    fake_chat(FakeModel({"role": "assistant", "content": "好"}))
    other = c.post("/api/merchant/shop/chat", json={"text": "hi", "chat_id": out["chat_id"]}, headers=merchant(CLERK))
    assert other.status_code == 404


def test_chat_trim_keeps_whole_turns():
    turns = []
    for i in range(CHAT_KEEP_TURNS + 3):
        turns += [
            {"role": "user", "content": f"第 {i} 句"},
            {"role": "assistant", "content": "", "tool_calls": [{"id": f"t{i}"}]},
            {"role": "tool", "tool_call_id": f"t{i}", "content": "{}"},
            {"role": "assistant", "content": "好"},
        ]
    kept = shop_agent.trim(turns)
    assert kept[0] == {"role": "user", "content": "第 3 句"}
    assert sum(m["role"] == "user" for m in kept) == CHAT_KEEP_TURNS
    assert len(kept) == CHAT_KEEP_TURNS * 4


def test_chat_saved(c, fake_chat):
    fake_chat(FakeModel({"role": "assistant", "content": "今天 12 单。"}))
    r = c.post("/api/merchant/shop/chat", json={"text": "今天几单"}, headers=merchant(CLERK)).json()
    assert r["drafts"] == [] and r["steps"] == []
    with SessionLocal() as db:
        chat = db.get(ShopChat, r["chat_id"])
        assert chat.merchant_user_id == user(CLERK).id
        assert [m["role"] for m in chat.messages] == ["user", "assistant"]
