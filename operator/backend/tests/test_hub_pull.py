"""从中台拉居民反馈、AI 真实用量（D-115）、周边好店商户优惠券（D-219）。中台用 httpx.MockTransport 假一个，只按约定的格式回。"""

import httpx

from app.config import HUB_TOKEN
from app.hub import Hub, get_hub
from app.main import app

FEEDBACK = [
    {
        "id": 1,
        "entry": "chat",
        "tag": "outdated",
        "content": "",
        "question": "高龄津贴多少钱",
        "answer": "每月 100 元",
        "user_label": "1栋住户",
        "created_at": "2026-11-10T08:00:00Z",
    },
    {
        "id": 2,
        "entry": "settings",
        "tag": "missing",
        "content": "想在线交物业费",
        "question": "",
        "answer": "",
        "user_label": "2栋住户",
        "created_at": "2026-11-10T08:05:00Z",
    },
]
MERCHANT_FEEDBACK = [
    {
        "id": 1,
        "kind": "answer",
        "kind_name": "AI 店长的答复",
        "merchant": "鲜多多生鲜",
        "who": "王店长（店长）",
        "reason": "数不对",
        "text": "营业额少了",
        "reply": "昨天营业额 1200 元",
        "trace_id": "t-1",
        "created_at": "2026-11-12T08:00:00Z",
    }
]
asked: list[httpx.Request] = []


def fake_hub(request: httpx.Request) -> httpx.Response:
    asked.append(request)
    assert request.headers["authorization"] == f"Bearer {HUB_TOKEN}"
    if request.url.path == "/api/internal/feedback":
        after = int(request.url.params["after_id"])
        return httpx.Response(200, json={"items": [f for f in FEEDBACK if f["id"] > after]})
    if request.url.path == "/api/internal/shop/feedback":
        after = int(request.url.params["after_id"])
        return httpx.Response(200, json={"items": [f for f in MERCHANT_FEEDBACK if f["id"] > after]})
    if request.url.path == "/api/internal/shop/coupons":
        return httpx.Response(
            200, json={"items": [{"id": 1, "merchant": "鲜多多生鲜", "rule": "满 30 减 5", "used": 4}]}
        )
    if request.url.path == "/api/internal/ai/usage":
        return httpx.Response(200, json={"days": 30, "items": [{"day": "2026-11-10", "model": "qwen-vl", "calls": 3}]})
    return httpx.Response(404, json={"detail": "Not Found"})


def test_pull_feedback_once(client, operator, tester):
    app.dependency_overrides[get_hub] = lambda: Hub(httpx.MockTransport(fake_hub))
    try:
        assert client.post("/api/feedback/hub/pull", headers=tester).status_code == 403  # 测试账号只能看
        assert client.post("/api/feedback/hub/pull", headers=operator).json() == {"imported": 3}  # 居民 2 条、商户 1 条
        # 再拉一次从上次的编号往后拉，不会重复
        assert client.post("/api/feedback/hub/pull", headers=operator).json() == {"imported": 0}
        last = {r.url.path: r.url.params["after_id"] for r in asked}
        assert last == {"/api/internal/feedback": "2", "/api/internal/shop/feedback": "1"}
        items = client.get("/api/feedback", params={"status": "pending"}, headers=operator).json()["items"]
        mine = [f for f in items if f["from_hub"]]
        assert {f["tag"] for f in mine} == {"outdated", "missing"}
        chat = next(f for f in mine if f["tag"] == "outdated" and f["source"] == "resident")
        assert "居民问：高龄津贴多少钱" in chat["content"] and "AI 答：每月 100 元" in chat["content"]
        assert chat["source"] == "resident" and chat["community"]["name"] == "澍园小区"
        shop = next(f for f in mine if f["source"] == "merchant")
        assert shop["tag"] == "outdated" and "鲜多多生鲜 王店长（店长）" in shop["content"]
        assert "AI 店长答：昨天营业额 1200 元" in shop["content"] and "追踪号：t-1" in shop["content"]
    finally:
        app.dependency_overrides.pop(get_hub)


def test_usage_passthrough(client, operator):
    app.dependency_overrides[get_hub] = lambda: Hub(httpx.MockTransport(fake_hub))
    try:
        r = client.get("/api/pricing/hub-usage", headers=operator)
        assert r.json()["items"][0]["calls"] == 3
    finally:
        app.dependency_overrides.pop(get_hub)


def test_shop_coupons_passthrough(client, operator):
    """周边好店商户发的券（D-219）：从中台现取，原样给页面"""
    app.dependency_overrides[get_hub] = lambda: Hub(httpx.MockTransport(fake_hub))
    try:
        r = client.get("/api/market/shop-coupons", headers=operator)
        assert r.json()["items"][0] == {"id": 1, "merchant": "鲜多多生鲜", "rule": "满 30 减 5", "used": 4}
    finally:
        app.dependency_overrides.pop(get_hub)


def test_hub_down_is_502(client, operator):
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("连接被拒绝", request=request)

    app.dependency_overrides[get_hub] = lambda: Hub(httpx.MockTransport(down))
    try:
        r = client.post("/api/feedback/hub/pull", headers=operator)
        assert r.status_code == 502 and "中台连不上" in r.json()["detail"]
    finally:
        app.dependency_overrides.pop(get_hub)
