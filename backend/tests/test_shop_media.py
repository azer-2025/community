"""AI 店长的图片、语音、门店、反馈（D-225，docs/rules/shop.md「AI 店长」）：拍商品认出名字价格、存成商品照片，居民看得到；
对话里发图片先看图再交给 AI 店长；语音转文字；选了当前门店 AI 店长按这家查；「回答不对」存下来。看图、听写的模型换成假的。"""

import pytest
from community_fixtures import fake_storage, jpeg
from sqlalchemy import select
from test_agent import FakeModel
from test_shop_agent import CLERK, OWNER, c, done_order, fake_chat, merchant  # noqa: F401 夹具

from app.ai import asr, vision
from app.ai.asr import Transcript
from app.ai.client import AiError
from app.ai.vision import VisionResult
from app.db import SessionLocal
from app.models.merchant import MerchantUser
from app.models.shop import MerchantFeedback, ShopProduct


@pytest.fixture
def files(monkeypatch):
    return fake_storage(monkeypatch)


def fake_vision(monkeypatch, text: str):
    seen = []

    def describe(http, db, path, prompt, *, caller="cli"):
        seen.append((path.read_bytes()[:2], prompt, caller))
        return VisionResult(text, 10, 10, 0.0)

    monkeypatch.setattr(vision, "describe", describe)
    return seen


def stores(phone: str) -> list[int]:
    with SessionLocal() as db:
        return [s.id for s in db.scalar(select(MerchantUser).where(MerchantUser.phone == phone)).merchant.stores]


def test_snap_product(c, files, monkeypatch):  # noqa: F811
    h = merchant(OWNER)
    store = stores(OWNER)[0]
    shot = c.post("/api/merchant/shop/products/photo", files={"file": ("a.jpg", jpeg())}, headers=h)
    assert shot.status_code == 201, shot.text
    ref = {k: shot.json()[k] for k in ("photo_id", "thumb_id")}
    fake_vision(monkeypatch, '```json\n{"name": "农夫山泉 550ml", "category": "饮料", "price_yuan": 2.5}\n```')
    guess = c.post("/api/merchant/shop/products/recognize", json=ref, headers=h).json()
    assert guess == {"name": "农夫山泉 550ml", "category": "饮料", "price_fen": 250, "same_name_id": None}
    made = c.post(
        "/api/merchant/shop/products",
        json={"store_id": store, "name": guess["name"], "category": "饮料", "price_fen": 250, "photo": ref},
        headers=h,
    ).json()
    assert made["thumb"] and made["photo"]
    # 居民在周边好店看得到照片
    _, rh = done_order()
    items = c.get(f"/api/resident/shops/{store}", headers=rh).json()["items"]
    assert next(x for x in items if x["id"] == made["id"])["thumb"]
    # 别人拍的照片挂不上；店员不能拍商品
    other = merchant("13900000101")
    assert c.post("/api/merchant/shop/products/recognize", json=ref, headers=other).status_code == 404
    assert (
        c.post(
            "/api/merchant/shop/products/photo", files={"file": ("a.jpg", jpeg())}, headers=merchant(CLERK)
        ).status_code
        == 403
    )
    # 认不出：字段空着，店长自己填
    fake_vision(monkeypatch, "看不清")
    assert c.post("/api/merchant/shop/products/recognize", json=ref, headers=h).json()["name"] == ""
    # 打不开的图
    bad = c.post("/api/merchant/shop/products/photo", files={"file": ("a.jpg", b"xx")}, headers=h)
    assert bad.status_code == 400


def test_product_detail_description_and_gallery(c, files):  # noqa: F811
    h = merchant(OWNER)
    store = stores(OWNER)[0]
    first = c.post("/api/merchant/shop/products/photo", files={"file": ("cover.jpg", jpeg())}, headers=h).json()
    second = c.post("/api/merchant/shop/products/photo", files={"file": ("banner.jpg", jpeg())}, headers=h).json()
    cover = {k: first[k] for k in ("photo_id", "thumb_id")}
    banner = {k: second[k] for k in ("photo_id", "thumb_id")}
    made = c.post(
        "/api/merchant/shop/products",
        json={
            "store_id": store,
            "name": "详情图测试商品",
            "category": "测试",
            "price_fen": 800,
            "photo": cover,
            "description": "封面之外的轮播图和详情描述",
            "gallery": [banner],
        },
        headers=h,
    )
    assert made.status_code == 201, made.text
    p = made.json()
    assert p["description"] == "封面之外的轮播图和详情描述"
    assert len(p["gallery"]) == 1
    try:
        _, rh = done_order()
        detail = c.get(f"/api/resident/shops/products/{p['id']}", headers=rh)
        assert detail.status_code == 200, detail.text
        data = detail.json()
        assert data["description"] == "封面之外的轮播图和详情描述"
        assert len(data["photos"]) == 2
        assert data["store"]["id"] == store

        # 改描述、清空轮播图，详情页跟着变
        changed = c.put(
            f"/api/merchant/shop/products/{p['id']}",
            json={"description": "改过的详情", "gallery": []},
            headers=h,
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()["description"] == "改过的详情" and changed.json()["gallery"] == []
        data = c.get(f"/api/resident/shops/products/{p['id']}", headers=rh).json()
        assert data["description"] == "改过的详情"
        assert len(data["photos"]) == 1

        # 轮播图超过上限不保存
        too_many = c.put(
            f"/api/merchant/shop/products/{p['id']}",
            json={"gallery": [banner] * 7},
            headers=h,
        )
        assert too_many.status_code == 400
    finally:
        with SessionLocal() as db:
            product = db.get(ShopProduct, p["id"])
            if product:
                db.delete(product)
                db.commit()


def test_gallery_only_promotes_cover(c, files):  # noqa: F811
    h = merchant(OWNER)
    store = stores(OWNER)[0]
    shot = c.post("/api/merchant/shop/products/photo", files={"file": ("only.jpg", jpeg())}, headers=h).json()
    ref = {k: shot[k] for k in ("photo_id", "thumb_id")}
    made = c.post(
        "/api/merchant/shop/products",
        json={
            "store_id": store,
            "name": "只传了轮播图的测试商品",
            "category": "测试",
            "price_fen": 900,
            "gallery": [ref],
        },
        headers=h,
    )
    assert made.status_code == 201, made.text
    p = made.json()
    assert p["photo_id"] == ref["photo_id"] and p["thumb_id"] == ref["thumb_id"]
    assert p["photo"] and p["thumb"] and p["gallery"] == []
    with SessionLocal() as db:
        product = db.get(ShopProduct, p["id"])
        if product:
            db.delete(product)
            db.commit()


def test_chat_image_store_and_feedback(c, files, monkeypatch, fake_chat):  # noqa: F811
    seen = fake_vision(monkeypatch, "一张手写价签：豆浆 3 元。")
    r = c.post("/api/merchant/shop/chat/image", files={"file": ("a.jpg", jpeg())}, headers=merchant(CLERK))
    assert r.json() == {"note": "一张手写价签：豆浆 3 元。"} and seen[0][2] == "shop-chat"

    model = FakeModel({"role": "assistant", "content": "好的"})
    fake_chat(model)
    store = stores(OWNER)[0]
    out = c.post(
        "/api/merchant/shop/chat",
        json={"text": "这个价对吗", "image_note": r.json()["note"], "store_id": store},
        headers=merchant(OWNER),
    ).json()
    said = model.seen[0][0][-1]["content"]
    assert f"门店编号 {store}" in said and "图里是：一张手写价签：豆浆 3 元。" in said and said.endswith("这个价对吗")
    # 别家的门店选不了
    other_store = stores("13900000101")[0]
    bad = c.post("/api/merchant/shop/chat", json={"text": "hi", "store_id": other_store}, headers=merchant(OWNER))
    assert bad.status_code == 404

    url = f"/api/merchant/shop/chat/{out['chat_id']}/feedback"
    assert c.post(url, json={"good": False, "reason": "随便"}, headers=merchant(OWNER)).status_code == 400
    body = {"good": False, "reason": "数不对", "text": "营业额少了", "trace_id": out["trace_id"], "reply": "好的"}
    assert c.post(url, json=body, headers=merchant(OWNER)).status_code == 201
    assert c.post(url, json={"good": True}, headers=merchant(OWNER)).status_code == 201
    assert c.post(url, json={"good": True}, headers=merchant(CLERK)).status_code == 404, "别人的对话不能评"
    with SessionLocal() as db:
        rows = db.scalars(select(MerchantFeedback).where(MerchantFeedback.chat_id == out["chat_id"])).all()
        assert [(x.good, x.reason, x.text) for x in rows] == [(False, "数不对", "营业额少了"), (True, "", "")]

    def broken(*a, **k):
        raise AiError("模型挂了")

    monkeypatch.setattr(vision, "describe", broken)
    r = c.post("/api/merchant/shop/chat/image", files={"file": ("a.jpg", jpeg())}, headers=merchant(OWNER))
    assert r.status_code == 502 and "看不了图" in r.json()["detail"]


def test_voice(c, monkeypatch):  # noqa: F811
    got = []

    def transcribe(http, db, audio, *, speakers=None, diarize=False, caller="cli"):
        got.append((audio.suffix, caller))
        return Transcript("今天生意怎么样", [], 2.0, 0.0)

    monkeypatch.setattr(asr, "transcribe", transcribe)
    r = c.post("/api/merchant/shop/voice", files={"file": ("v.webm", b"RIFF....")}, headers=merchant(CLERK))
    assert r.json() == {"text": "今天生意怎么样"} and got == [(".webm", "shop-voice")]
    assert (
        c.post("/api/merchant/shop/voice", files={"file": ("v.exe", b"x")}, headers=merchant(OWNER)).status_code == 400
    )
    big = b"x" * (5 * 1024 * 1024 + 1)
    assert (
        c.post("/api/merchant/shop/voice", files={"file": ("v.m4a", big)}, headers=merchant(OWNER)).status_code == 400
    )
    monkeypatch.setattr(asr, "transcribe", lambda *a, **k: Transcript("", [], 0, 0))
    assert (
        c.post("/api/merchant/shop/voice", files={"file": ("v.m4a", b"x")}, headers=merchant(OWNER)).status_code == 422
    )


def test_guess_parse():
    from app.services.shop_media import parse_guess

    assert parse_guess('{"name": "鸡蛋", "category": "", "price_yuan": null}').price_fen is None
    assert parse_guess('{"name": "鸡蛋", "price_yuan": "abc"}').price_fen is None
    assert parse_guess("不是 json").name == ""


def test_app_feedback_and_pull(c):  # noqa: F811
    from app import config

    svc = {"Authorization": f"Bearer {config.SERVICE_TOKEN}"}
    before = c.get("/api/internal/shop/feedback", headers=svc).json()["items"]
    last = before[-1]["id"] if before else 0
    h = merchant(CLERK)
    assert c.post("/api/merchant/shop/feedback", json={"tag": "随便", "text": "x"}, headers=h).status_code == 400
    assert c.post("/api/merchant/shop/feedback", json={"tag": "出错了", "text": "  "}, headers=h).status_code == 400
    r = c.post("/api/merchant/shop/feedback", json={"tag": "出错了", "text": "接单页点了没反应"}, headers=h)
    assert r.status_code == 201
    got = c.get(f"/api/internal/shop/feedback?after_id={last}", headers=svc).json()["items"]
    mine = got[-1]
    assert (mine["kind"], mine["kind_name"], mine["reason"], mine["text"]) == (
        "app",
        "帮助与反馈",
        "出错了",
        "接单页点了没反应",
    )
    assert mine["merchant"] == "鲜多多生鲜"
    assert "店员" in mine["who"]
    assert all(x["id"] > last for x in got)
    assert c.get("/api/internal/shop/feedback").status_code in (401, 403), "要服务令牌"
