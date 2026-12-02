"""营销内容（D-216，docs/rules/marketing.md）：确认后才能导出、发布（B3-57）、历史稿复制（B3-59）、小红书和抖音拆格式
（B4-53、B3-58）、AI 配图（B4-52，万相换成假的）、推送只给同意的居民、每户每周上限（B4-54、B4-55）、居民端周边好店
看得到已发布的（B5-52）、浏览点击统计（B5-53）、内容抽查的事实检查（B5-54）。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.ai import client as ai_client
from app.ai import image as ai_image
from app.ai import label
from app.db import SessionLocal
from app.main import app
from app.models.houses import Resident
from app.models.marketing import MarketingContent, MarketingEvent, MarketingOptin, MarketingPush
from app.models.merchant import Merchant, MerchantUser
from app.models.shop import ShopProduct
from app.rules.ai_label import TEXT_FOOTER
from app.rules.marketing import PUSH_PER_WEEK
from app.security import create_merchant_token, create_resident_token
from app.services import marketing, notify
from app.storage.buckets import BUCKETS

OWNER = "13900000101"  # 老街坊早餐铺
OTHER = "13900000201"  # 鲜多多


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def merchant(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return {"Authorization": f"Bearer {create_merchant_token(user.id)}"}


def resident_header(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def new_draft(phone: str, body: str, channel: str = "moments") -> int:
    with SessionLocal() as db:
        user = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        c = MarketingContent(
            merchant_id=user.merchant_id, channel=channel, body=body, flagged=marketing.check(body), created_by=user.id
        )
        marketing.apply_shape(c)
        db.add(c)
        db.commit()
        return c.id


def test_confirm_before_export_and_publish(c):
    h = merchant(OWNER)
    cid = new_draft(OWNER, "热干面 7 元，全网最低。")
    base = f"/api/merchant/marketing/contents/{cid}"
    # 草稿：不能导出、不能发布
    r = c.get(f"{base}/export", headers=h)
    assert (r.status_code, r.json()["detail"]) == (400, "商户确认后才能复制、导出")
    assert c.post(f"{base}/publish", headers=h).json()["detail"] == "这条内容现在是「草稿」，不能发布到周边好店"
    # 有违禁词、有〔待补〕不能确认
    assert "违禁词" in c.post(f"{base}/confirm", headers=h).json()["detail"]
    c.put(base, json={"text": "热干面 7 元。\n店在〔待补：门店地址〕"}, headers=h)
    assert "〔待补" in c.post(f"{base}/confirm", headers=h).json()["detail"]
    c.put(base, json={"text": f"热干面 7 元。\n店在东门对面。\n{TEXT_FOOTER}"}, headers=h)
    done = c.post(f"{base}/confirm", headers=h).json()
    assert (done["status"], done["exportable"]) == ("confirmed", True)
    # 确认后不能改；导出带 AI 标识，正文里写了也只留一行
    assert c.put(base, json={"text": "改一改"}, headers=h).status_code == 400
    text = c.get(f"{base}/export", headers=h).text
    assert text == f"热干面 7 元。\n店在东门对面。\n{TEXT_FOOTER}"
    assert c.post(f"{base}/publish", headers=h).json()["status"] == "published"
    assert c.post(f"{base}/withdraw", headers=h).json()["status"] == "withdrawn"
    assert c.get(f"{base}/export", headers=h).status_code == 400  # 下架了不能再导出
    assert c.post(f"{base}/delete", headers=h).status_code == 404
    # 别家商户 404
    assert c.get(f"{base}/export", headers=merchant(OTHER)).status_code == 404


def test_copy_history(c):
    h = merchant(OWNER)
    cid = new_draft(OWNER, "标题：早餐铺\n热干面 7 元。\n\n#汉阳早餐 #热干面 #社区小店", channel="xhs")
    c.post(f"/api/merchant/marketing/contents/{cid}/confirm", headers=h)
    copy = c.post(f"/api/merchant/marketing/contents/{cid}/copy", headers=h)
    assert copy.status_code == 201
    new = copy.json()
    assert (new["status"], new["source_id"], new["title"], new["tags"]) == (
        "draft",
        cid,
        "早餐铺",
        ["汉阳早餐", "热干面", "社区小店"],
    )
    edited = c.put(
        f"/api/merchant/marketing/contents/{new['id']}",
        json={"text": "标题：东门早餐\n豆皮 8 元。\n#汉阳早餐 #豆皮 #早餐"},
        headers=h,
    ).json()
    assert (edited["title"], edited["tags"]) == ("东门早餐", ["汉阳早餐", "豆皮", "早餐"])
    listed = c.get("/api/merchant/marketing/contents?status=draft&channel=xhs", headers=h).json()["items"]
    assert listed[0]["id"] == new["id"] and all(x["status"] == "draft" for x in listed)
    assert c.get("/api/merchant/marketing/contents?status=x", headers=h).status_code == 400


def test_parse_xhs():
    title, body, tags = marketing.parse_xhs(
        "标题：社区东门的早餐铺 ☀️\n正文：我们店在东门对面。\n\n热干面 7 元。\n标签：#汉阳早餐 #热干面 #社区小店"
    )
    assert (title, body, tags) == (
        "社区东门的早餐铺 ☀️",
        "我们店在东门对面。\n\n热干面 7 元。",
        ["汉阳早餐", "热干面", "社区小店"],
    )
    title, body, tags = marketing.parse_xhs("早餐铺开门啦\n热干面 7 元。\n#早餐 #热干面 #汉阳")
    assert (title, tags) == ("早餐铺开门啦", ["早餐", "热干面", "汉阳"])
    assert marketing.parse_xhs("只有一句话。") == ("", "只有一句话。", [])


def test_parse_video():
    shots, music = marketing.parse_video(
        "镜头序号｜时长（秒）｜画面｜台词或字幕\n"
        "1｜3秒｜锅里烫面｜早上 6 点开卖\n"
        "2 | 5 | 淋芝麻酱 | 7 块一碗\n"
        "3｜4s｜店门口｜东门对面\n"
        "建议配乐：轻快"
    )
    assert [(s["no"], s["seconds"], s["scene"], s["line"]) for s in shots] == [
        (1, 3.0, "锅里烫面", "早上 6 点开卖"),
        (2, 5.0, "淋芝麻酱", "7 块一碗"),
        (3, 4.0, "店门口", "东门对面"),
    ]
    assert music == "轻快"
    assert marketing.parse_video("不是脚本") == ([], "")


def test_ai_image(c, monkeypatch):
    """配图（B4-52）：万相、下载、存储都换成假的；图上画了「AI 生成」、文件里有隐式标识（A2-63）；最多 3 张，万相出错给商户一句话。"""
    import io

    from PIL import Image

    png = io.BytesIO()
    Image.new("RGB", (552, 736), "white").save(png, "PNG")
    prompts: list[str] = []
    stored: dict[str, bytes] = {}

    def fake_t2i(http, db, prompt, *, size, n=1, caller):
        prompts.append(prompt)
        assert caller == "marketing" and size == "1080*1440"
        return ai_image.ImageResult(["https://wanx.example/1.png"], 0.14)

    monkeypatch.setattr(ai_image, "text_to_image", fake_t2i)
    monkeypatch.setattr(ai_client, "download", lambda http, url: png.getvalue())
    monkeypatch.setattr(
        marketing.storage, "put_bytes", lambda bucket, key, data, ct: stored.__setitem__(f"{bucket.name}/{key}", data)
    )
    monkeypatch.setattr(marketing.storage, "temp_link", lambda bucket, key: f"https://s.example/{key}")
    h = merchant(OWNER)
    with SessionLocal() as db:
        noodle = db.scalar(select(ShopProduct.id).where(ShopProduct.name == "热干面"))
    cid = new_draft(OWNER, "标题：早餐\n热干面 7 元。\n#早餐 #汉阳 #热干面", channel="xhs")
    with SessionLocal() as db:
        db.get(MarketingContent, cid).product_ids = [noodle]
        db.commit()
    for i in range(3):
        r = c.post(f"/api/merchant/marketing/contents/{cid}/images", headers=h)
        assert r.status_code == 201 and len(r.json()["images"]) == i + 1
    assert "热干面" in prompts[0] and "不要出现任何文字" in prompts[0]
    assert all(Image.open(io.BytesIO(v)).format == "WEBP" for v in stored.values())
    # 桶名要从注册表拿（直接引 buckets/marketing.py 里的 BUCKET，域名是空的，会写到「hys-」桶）
    assert all(
        k.startswith(f"{BUCKETS['marketing'].name}/") and BUCKETS["marketing"].domain == "marketing" for k in stored
    )
    for v in stored.values():
        assert label.read_aigc(v)["ProduceID"] == f"hys-marketing-{cid}"
        img = Image.open(io.BytesIO(v)).convert("RGB")
        assert img.size == (552, 736) and len(set(img.getdata())) > 1  # 白图上画了标识
    r = c.post(f"/api/merchant/marketing/contents/{cid}/images", headers=h)
    assert (r.status_code, r.json()["detail"]) == (400, "一条内容最多配 3 张图，先删掉一张")
    first = r = c.get(f"/api/merchant/marketing/contents/{cid}", headers=h).json()["images"][0]["id"]
    assert len(c.delete(f"/api/merchant/marketing/contents/{cid}/images/{first}", headers=h).json()["images"]) == 2

    def broken(*args, **kwargs):
        raise ai_client.AiError("DataInspectionFailed")

    monkeypatch.setattr(ai_image, "text_to_image", broken)
    r = c.post(f"/api/merchant/marketing/contents/{cid}/images", headers=h)
    assert (r.status_code, r.json()["detail"]) == (502, "配图暂时生成不了，请稍后再试")


@pytest.fixture
def clean_push():
    """推送测试从干净状态开始：清掉演示数据里的同意和推送。"""
    with SessionLocal() as db:
        db.execute(delete(MarketingPush))
        db.execute(delete(MarketingOptin))
        db.commit()


def two_houses() -> tuple[list[Resident], Resident]:
    """一户两个已激活的居民（同一户），另一户一个。"""
    with SessionLocal() as db:
        rows = db.scalars(select(Resident).where(Resident.activated).order_by(Resident.id)).all()
        by_house: dict[int, list[Resident]] = {}
        for r in rows:
            by_house.setdefault(r.house_id, []).append(r)
        pair = next(v for v in by_house.values() if len(v) >= 2)[:2]
        single = next(v[0] for v in by_house.values() if v[0].house_id != pair[0].house_id)
        return pair, single


def published(phone: str, body: str) -> int:
    cid = new_draft(phone, body)
    with SessionLocal() as db:
        c = db.get(MarketingContent, cid)
        marketing.act(c, "confirm", c.created_by)
        marketing.act(c, "publish", c.created_by)
        db.commit()
    return cid


def test_push_only_optin_and_weekly_limit(c, clean_push):
    pair, single = two_houses()
    h = merchant(OWNER)
    for r in pair:
        assert c.put("/api/resident/shops/subscribe", json={"on": True}, headers=resident_header(r)).json() == {
            "on": True
        }
    assert c.get("/api/resident/shops/subscribe", headers=resident_header(single)).json() == {"on": False}  # 默认关
    draft = new_draft(OWNER, "豆皮 8 元。")
    assert (
        c.post(f"/api/merchant/marketing/contents/{draft}/push", headers=h).json()["detail"]
        == "发布到周边好店之后才能推送"
    )
    first = published(OWNER, "热干面 7 元。")
    got = c.post(f"/api/merchant/marketing/contents/{first}/push", headers=h).json()
    assert (got["households"], got["residents"], got["skipped_full"]) == (1, 2, 0)  # 同一户两个人，算一户
    assert (
        c.post(f"/api/merchant/marketing/contents/{first}/push", headers=h).json()["detail"]
        == "这条已经推送过了，一条内容只推一次"
    )
    with SessionLocal() as db:
        assert {p.resident_id for p in db.scalars(select(MarketingPush))} == {r.id for r in pair}  # 没同意的没推
        # 居民端「消息」里也收到一条，点进去是这条内容（D-229）
        for r in pair:
            got = [m for m in notify.sent_to(db, "shops", resident_id=r.id) if m.link == f"/s/shops/post/{first}"]
            assert len(got) == 1 and got[0].channel == "app"
        assert not [m for m in notify.sent_to(db, "shops", resident_id=single.id) if m.link == f"/s/shops/post/{first}"]
    # 第二条：别的商户推的也算进每户每周的数
    second = published(OTHER, "莲藕 9.9 元一斤。")
    assert c.post(f"/api/merchant/marketing/contents/{second}/push", headers=merchant(OTHER)).json()["households"] == 1
    # 第三条：这户这周已经收了 2 条，不推；刚打开开关的另一户照推
    c.put("/api/resident/shops/subscribe", json={"on": True}, headers=resident_header(single))
    third = published(OWNER, "蛋酒 5 元。")
    got = c.post(f"/api/merchant/marketing/contents/{third}/push", headers=h).json()
    assert (got["households"], got["skipped_full"], got["per_week"]) == (1, 1, PUSH_PER_WEEK)
    with SessionLocal() as db:
        assert (
            db.scalar(select(func.count()).select_from(MarketingPush).where(MarketingPush.house_id == pair[0].house_id))
            == 4
        )
    # 关掉开关就不再推
    c.put("/api/resident/shops/subscribe", json={"on": False}, headers=resident_header(single))
    fourth = published(OWNER, "面窝 1.5 元。")
    assert c.post(f"/api/merchant/marketing/contents/{fourth}/push", headers=h).json()["households"] == 0
    inbox = c.get("/api/resident/shops/inbox", headers=resident_header(pair[0])).json()
    assert [x["id"] for x in inbox] == [second, first] and not inbox[0]["opened"]


def test_resident_sees_published_only(c):
    pair, _ = two_houses()
    rh = resident_header(pair[0])
    live = published(OWNER, "早餐铺 6 点开门。")
    draft = new_draft(OWNER, "还在改的稿子")
    posts = c.get("/api/resident/shops/posts", headers=rh).json()
    ids = [p["id"] for p in posts]
    assert live in ids and draft not in ids
    with SessionLocal() as db:
        statuses = {db.get(MarketingContent, i).status for i in ids}
        store = db.scalar(select(Merchant).where(Merchant.name == "老街坊早餐铺")).stores[0]
    assert statuses == {"published"}
    post = next(p for p in posts if p["id"] == live)
    assert (post["store"], post["store_id"], post["ai_generated"]) == ("老街坊早餐铺", store.id, True)
    at_store = c.get(f"/api/resident/shops/posts?store_id={store.id}", headers=rh).json()
    assert live in [p["id"] for p in at_store]
    assert c.get(f"/api/resident/shops/posts/{draft}", headers=rh).status_code == 404
    c.post(f"/api/merchant/marketing/contents/{live}/withdraw", headers=merchant(OWNER))
    assert c.get(f"/api/resident/shops/posts/{live}", headers=rh).status_code == 404
    assert live not in [p["id"] for p in c.get("/api/resident/shops/posts", headers=rh).json()]


def test_views_and_clicks(c, clean_push):
    pair, single = two_houses()
    cid = published(OWNER, "豆皮 8 元一份。")
    with SessionLocal() as db:
        db.add(MarketingOptin(resident_id=pair[0].id))
        db.commit()
    c.post(f"/api/merchant/marketing/contents/{cid}/push", headers=merchant(OWNER))
    for r in (pair[0], pair[0], pair[1], single):  # 第一个人同一天看两次只算一次
        c.post("/api/resident/shops/posts/seen", json={"ids": [cid, cid]}, headers=resident_header(r))
    assert c.post(f"/api/resident/shops/posts/{cid}/click", headers=resident_header(pair[0])).json() == {
        "counted": True
    }
    assert c.post(f"/api/resident/shops/posts/{cid}/click", headers=resident_header(pair[0])).json() == {
        "counted": False
    }
    assert c.post(f"/api/resident/shops/posts/{cid}/share", headers=resident_header(pair[0])).status_code == 404
    stats = c.get(f"/api/merchant/marketing/contents/{cid}", headers=merchant(OWNER)).json()["stats"]
    assert stats == {"views": 3, "viewers": 3, "clicks": 1, "clickers": 1, "pushed": 1, "opened": 1}
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(MarketingEvent).where(MarketingEvent.content_id == cid)) == 4
    inbox = c.get("/api/resident/shops/inbox", headers=resident_header(pair[0])).json()
    assert inbox[0]["id"] == cid and inbox[0]["opened"] is True


def test_concurrent_seen_batches_count_each_post_once(c, monkeypatch):
    pair, _ = two_houses()
    headers = resident_header(pair[0])
    first = published(OWNER, "豆皮 8 元一份。")
    second = published(OWNER, "热干面 7 元一份。")
    gate = Barrier(2)
    visible = marketing.visible

    def sync_first_post(db, content):
        if content.id == first:
            gate.wait(timeout=10)
        return visible(db, content)

    monkeypatch.setattr(marketing, "visible", sync_first_post)

    def seen(ids):
        return c.post("/api/resident/shops/posts/seen", json={"ids": ids}, headers=headers)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(seen, ([first, second], [first])))
    assert all(r.status_code == 200 for r in responses)
    assert sum(r.json()["counted"] for r in responses) == 2
    with SessionLocal() as db:
        assert db.scalars(
            select(MarketingEvent.content_id)
            .where(MarketingEvent.content_id.in_([first, second]), MarketingEvent.resident_id == pair[0].id)
            .order_by(MarketingEvent.content_id)
        ).all() == [first, second]


def test_fact_check():
    with SessionLocal() as db:
        m = db.scalar(select(Merchant).where(Merchant.name == "老街坊早餐铺"))
        products = list(db.scalars(select(ShopProduct).where(ShopProduct.store_id == m.stores[0].id)))
        brief = {"promo": "这周蛋酒买二送一，两碗 10 元", "points": ""}
        ok = marketing.fact_check("热干面 7 元，豆皮 8 块，面窝 1块5，两碗蛋酒 10 元。", m, m.stores, products, brief)
        bad = marketing.fact_check("热干面 6 元，电话 13812345678。", m, m.stores, products, brief)
    assert ok == []
    assert bad == ["价格「6 元」商户没给过", "电话「13812345678」不是门店电话"]
