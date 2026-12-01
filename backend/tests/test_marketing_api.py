"""营销内容接口（B2-58、B2-59）：按渠道生成 3 稿存草稿、违禁词位置、改稿后重查、权限。DeepSeek 用 MockTransport 模拟。"""

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config
from app.agent import llm
from app.db import SessionLocal
from app.main import app
from app.models.marketing import MarketingContent
from app.models.merchant import MerchantUser
from app.models.shop import ShopProduct
from app.routers import marketing as router
from app.security import create_merchant_token

SEEN: list[dict] = []
# 第 2 稿故意带违禁词：D-242 会让模型只改这一处再交一稿，所以第 4 条是给它的修稿
REPLIES = [
    "老街坊这周起 6 点开门。\n热干面 7 元。",
    "全网最低！热干面 7 元。",
    "热干面 7 元。\n提示：地址请补上",
    "热干面 7 元，每天早上 6 点开门。",
]


@pytest.fixture
def deepseek(monkeypatch):
    SEEN.clear()
    replies = iter(REPLIES)

    def handler(request: httpx.Request) -> httpx.Response:
        SEEN.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": next(replies)}}]})

    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    monkeypatch.setattr(router, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return SEEN


@pytest.fixture
def c(deepseek):
    with TestClient(app) as client_:
        yield client_


def token(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return {"Authorization": f"Bearer {create_merchant_token(user.id)}"}


OWNER = "13900000101"  # 老街坊早餐铺店长


def product_ids(*names: str) -> list[int]:
    with SessionLocal() as db:
        return [db.scalar(select(ShopProduct.id).where(ShopProduct.name == n)) for n in names]


def test_meta(c):
    m = c.get("/api/merchant/marketing/meta", headers=token(OWNER)).json()
    assert m["channels"] == {"moments": "朋友圈", "xhs": "小红书", "douyin": "抖音脚本"}
    assert [s["name"] for s in m["stores"]] == ["老街坊早餐铺"]
    assert {p["name"] for p in m["products"]} == {"热干面", "豆皮", "蛋酒", "面窝"}


def test_generate_saves_three_drafts(c, deepseek):
    body = {
        "channel": "moments",
        "tone": "实在",
        "promo": "这周起每天早上6点开门",
        "product_ids": product_ids("热干面"),
    }
    r = c.post("/api/merchant/marketing/generate", json=body, headers=token(OWNER))
    assert r.status_code == 200, r.text
    drafts = r.json()
    # 3 稿 + 第 2 稿的修稿（它带了违禁词「全网最低」）
    assert len(drafts) == 3 and len(deepseek) == 4
    user_msg = deepseek[0]["messages"][1]["content"]
    assert user_msg.startswith("渠道：朋友圈。风格：实在。店名：老街坊早餐铺。")
    assert "商品：热干面 7 元" in user_msg and "地址：汉阳澍社区东门对面" in user_msg
    assert "必须做到：" in user_msg
    # D-242：生成后自查，违禁词改掉了才交
    assert not any(d["flagged"] for d in drafts)
    assert "全网最低" not in drafts[1]["body"] and "7 元" in drafts[1]["body"]
    assert {d["hint"] for d in drafts} >= {"地址请补上"}
    assert {d["status"] for d in drafts} == {"draft"}
    assert all("needs" in d and "warnings" in d for d in drafts)
    with SessionLocal() as db:
        saved = db.scalars(select(MarketingContent).where(MarketingContent.id.in_([d["id"] for d in drafts]))).all()
        assert {(s.channel, s.brief["tone"], s.ai_generated) for s in saved} == {("moments", "实在", True)}


@pytest.mark.parametrize(
    ("body", "status", "detail"),
    [
        ({"channel": "weibo", "promo": "x"}, 400, "请选择渠道"),
        ({"channel": "xhs", "tone": "搞笑", "promo": "x"}, 400, "请选择风格"),
        ({"channel": "xhs"}, 400, "至少写一下这次推什么，或者选几样商品"),
    ],
)
def test_bad_generate(c, body, status, detail):
    r = c.post("/api/merchant/marketing/generate", json=body, headers=token(OWNER))
    assert (r.status_code, r.json()["detail"]) == (status, detail)


def test_no_key_and_upstream_error(c, monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "")
    r = c.post("/api/merchant/marketing/generate", json={"channel": "xhs", "promo": "x"}, headers=token(OWNER))
    assert (r.status_code, r.json()["detail"]) == (503, "文案生成暂时不能用，请稍后再试")
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "test-key")
    failing = httpx.MockTransport(lambda request: httpx.Response(500))
    monkeypatch.setattr(router, "_client", lambda: httpx.AsyncClient(transport=failing))
    r = c.post("/api/merchant/marketing/generate", json={"channel": "xhs", "promo": "x"}, headers=token(OWNER))
    assert (r.status_code, r.json()["detail"]) == (502, "文案生成暂时不能用，请稍后再试")


def test_check_and_edit(c):
    r = c.post("/api/merchant/marketing/check", json={"text": "第一次来送蛋酒，吃了能减肥"}, headers=token(OWNER))
    assert [(f["word"], f["start"], f["end"]) for f in r.json()["flagged"]] == [("减肥", 11, 13)]
    # 价格写在「这次推」里，商品也选了：这样 3 稿都不会被判成编价格，只有第 2 稿要修为违禁词
    drafts = c.post(
        "/api/merchant/marketing/generate",
        json={"channel": "moments", "promo": "热干面 7 元一碗", "product_ids": product_ids("热干面")},
        headers=token(OWNER),
    ).json()
    assert all(not d["flagged"] for d in drafts), "生成时就该把违禁词改掉"
    cid = drafts[0]["id"]
    bad = c.put(f"/api/merchant/marketing/contents/{cid}", json={"text": "全网最低 热干面 7 元"}, headers=token(OWNER))
    assert [f["word"] for f in bad.json()["flagged"]] == ["全网最低"]  # 改稿后重查
    fixed = c.put(
        f"/api/merchant/marketing/contents/{cid}", json={"text": "热干面 7 元，价格实在。"}, headers=token(OWNER)
    )
    assert (fixed.json()["flagged"], fixed.json()["body"]) == ([], "热干面 7 元，价格实在。")
    r = c.put(f"/api/merchant/marketing/contents/{cid}", json={"text": "  "}, headers=token(OWNER))
    assert (r.status_code, r.json()["detail"]) == (400, "内容不能是空的")
    listed = c.get("/api/merchant/marketing/contents", headers=token(OWNER)).json()["items"]
    assert listed[0]["id"] == max(d["id"] for d in drafts)


def test_clerk_cannot_use(c):
    r = c.get("/api/merchant/marketing/meta", headers=token("13900000102"))
    assert (r.status_code, r.json()["detail"]) == (403, "只有店长能用这个功能")
