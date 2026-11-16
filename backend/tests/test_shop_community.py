"""商户在邻里社区（D-220，docs/rules/shop.md「社区动态与回复」）：以门店身份发帖、居民帖子流里标「商家」、
居民发帖选「提到的店」、商家只在跟本店有关的帖子下回复、待回复、每天条数、店员只用本门店、删帖删评论的边界、举报隐藏和后台审核。"""

import random

import pytest
from community_fixtures import fake_storage, jpeg, upload
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityPost
from app.models.houses import Building, House, Resident
from app.models.merchant import Merchant, MerchantStore, MerchantUser
from app.models.staff import Staff
from app.rules.community import REPORT_HIDE_AT
from app.rules.shop import STORE_POSTS_PER_DAY
from app.security import create_merchant_token, create_resident_token, create_token
from app.services import community
from app.timeutil import utcnow

FRESH_EAST, FRESH_SOUTH, ZHOU = "鲜多多生鲜（东门店）", "鲜多多生鲜（南门店）", "周记卤味"
M = "/api/merchant/shop/community"
C = "/api/community"


@pytest.fixture(scope="module")
def people() -> list[Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="商家社区测试楼")
        db.add(building)
        db.flush()
        rows = []
        for i in range(REPORT_HIDE_AT + 1):
            house = House(building=building, unit="1", room=f"0{i + 1}03")
            db.add(house)
            db.flush()
            rows.append(Resident(house=house, name=f"居民{i}", phone=f"1993355000{i}", activated=True))
            db.add(rows[-1])
        db.commit()
        for r in rows:
            db.refresh(r)
        db.expunge_all()
        return rows


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    monkeypatch.setattr(community, "kick_image_check", lambda: None)
    with TestClient(app) as client_:
        yield client_


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def auth(r: Resident) -> dict[str, str]:
    return bearer(create_resident_token(r.id, r.house_id))


def owner(merchant: str) -> dict[str, str]:
    with SessionLocal() as db:
        m = db.scalar(select(Merchant.id).where(Merchant.name == merchant))
        u = db.scalar(select(MerchantUser).where(MerchantUser.merchant_id == m, MerchantUser.role == "owner"))
        return bearer(create_merchant_token(u.id))


def clerk(phone: str) -> dict[str, str]:
    with SessionLocal() as db:
        return bearer(create_merchant_token(db.scalar(select(MerchantUser.id).where(MerchantUser.phone == phone))))


def sid(name: str) -> int:
    with SessionLocal() as db:
        return db.scalar(select(MerchantStore.id).where(MerchantStore.name == name))


def store_post(c, who: dict, store: str, title="今天到了洪山菜薹", n=1):
    ids = [upload(c, f"{M}/uploads", who, jpeg(900, 1200)) for _ in range(n)]
    return c.post(
        f"{M}/posts",
        json={
            "store_id": sid(store),
            "title": title,
            "body": "早上 7 点到货，先到先得",
            "topic": "food",
            "file_ids": ids,
        },
        headers=who,
    )


def resident_note(c, r: Resident, store: str | None, title="鲜多多的藕真粉"):
    ids = [upload(c, f"{C}/uploads", auth(r), jpeg())]
    body = {"kind": "note", "title": title, "body": "煨汤一绝", "topic": "food", "file_ids": ids}
    if store:
        body["store_id"] = sid(store)
    return c.post(f"{C}/posts", json=body, headers=auth(r))


def clear_today(store: str) -> None:
    """每天条数按门店算：先删掉这家门店今天发过的，测试互不影响。"""
    with SessionLocal() as db:
        for p in db.scalars(select(CommunityPost).where(CommunityPost.store_id == sid(store))):
            if p.merchant_user_id:
                community.remove(db, p)
        db.commit()


def test_store_post_in_resident_feed(c, people):
    clear_today(FRESH_EAST)
    boss = owner("鲜多多生鲜")
    r = store_post(c, boss, FRESH_EAST)
    assert r.status_code == 201, r.text
    post = r.json()
    assert post["by_store"] and post["author"]["nickname"] == FRESH_EAST and post["author"]["where"] == "商家"
    assert post["store"] == {"id": sid(FRESH_EAST), "name": FRESH_EAST} and len(post["photos"]) == 1

    feed = c.get(f"{C}/posts", headers=auth(people[0])).json()["items"]
    card = next(x for x in feed if x["id"] == post["id"])
    assert card["author"]["store_id"] == sid(FRESH_EAST) and card["author"]["where"] == "商家"
    assert card["cover"] and card["store"]["name"] == FRESH_EAST
    detail = c.get(f"{C}/posts/{post['id']}", headers=auth(people[0])).json()
    assert detail["mine"] is False and detail["author"]["nickname"] == FRESH_EAST
    only = c.get(f"{C}/posts", params={"store_id": sid(FRESH_EAST)}, headers=auth(people[0])).json()["items"]
    assert post["id"] in [x["id"] for x in only] and all(x["store"]["id"] == sid(FRESH_EAST) for x in only)

    mine = c.get(f"{M}/posts", headers=boss).json()["items"]
    assert mine[0]["id"] == post["id"] and mine[0]["by_store"]
    assert c.put(f"{C}/posts/{post['id']}/like", json={"on": True}, headers=auth(people[1])).json()["likes"] == 1


def test_store_post_checks(c, people):
    boss = owner("鲜多多生鲜")
    assert store_post(c, boss, FRESH_EAST, n=0).status_code == 400, "和居民一样至少一张照片"
    bad = c.post(
        f"{M}/posts", json={"store_id": sid(FRESH_EAST), "title": "", "topic": "food", "file_ids": [1]}, headers=boss
    )
    assert bad.status_code == 400
    other = c.post(
        f"{M}/posts", json={"store_id": sid(ZHOU), "title": "别家的店", "topic": "food", "file_ids": [1]}, headers=boss
    )
    assert other.status_code == 404, "只能用本商户的门店"


def test_clerk_only_own_store_and_per_day(c, people):
    east = clerk("13900000202")
    meta = c.get(f"{M}/meta", headers=east).json()
    assert [s["name"] for s in meta["stores"]] == [FRESH_EAST] and meta["limits"]["per_day"] == STORE_POSTS_PER_DAY
    assert store_post(c, east, FRESH_SOUTH).status_code == 404, "店员不能用别的门店发"

    clear_today(FRESH_SOUTH)
    boss = owner("鲜多多生鲜")
    for i in range(STORE_POSTS_PER_DAY):
        assert store_post(c, boss, FRESH_SOUTH, title=f"南门店第 {i + 1} 条").status_code == 201
    full = store_post(c, boss, FRESH_SOUTH, title="再发一条")
    assert full.status_code == 409 and "明天再发" in full.json()["detail"]
    south_posts = c.get(f"{M}/posts", headers=east).json()["items"]
    assert all(p["store"]["name"] == FRESH_EAST for p in south_posts), "店员只看本门店的"


def test_mention_reply_and_waiting(c, people):
    a, b = people[0], people[1]
    with SessionLocal() as db:
        nowhere = db.scalar(select(MerchantStore.id).order_by(MerchantStore.id.desc())) + 999
    r = c.post(
        f"{C}/posts",
        json={"kind": "note", "title": "x", "topic": "food", "file_ids": [], "store_id": nowhere},
        headers=auth(a),
    )
    assert r.status_code == 404

    post = resident_note(c, a, FRESH_EAST).json()
    assert post["store"]["name"] == FRESH_EAST and post["author"]["where"] != "商家"
    plain = resident_note(c, a, None, title="没提哪家店").json()

    east = clerk("13900000202")
    mentions = c.get(f"{M}/posts", params={"who": "resident"}, headers=east).json()["items"]
    row = next(x for x in mentions if x["id"] == post["id"])
    assert not row["by_store"] and not row["waiting"]
    assert plain["id"] not in [x["id"] for x in mentions]
    assert c.get(f"{M}/posts/{plain['id']}", headers=east).status_code == 404, "跟本店无关的帖子看不到"
    assert c.post(f"{M}/posts/{plain['id']}/comments", json={"body": "来看看"}, headers=east).status_code == 404

    asked = c.post(f"{C}/posts/{post['id']}/comments", json={"body": "在哪个门？"}, headers=auth(b)).json()
    first = asked[-1]["id"]
    row = next(
        x
        for x in c.get(f"{M}/posts", params={"who": "resident"}, headers=east).json()["items"]
        if x["id"] == post["id"]
    )
    assert row["waiting"]
    assert c.get(f"{M}/meta", headers=east).json()["counts"]["waiting"]["resident"] >= 1

    detail = c.post(
        f"{M}/posts/{post['id']}/comments", json={"body": "东门对面就是，欢迎来", "reply_to": first}, headers=east
    ).json()
    mine = detail["comment_list"][-1]
    assert mine["by_store"] and mine["can_delete"] and mine["reply_to_name"] == asked[-1]["author"]["nickname"]
    assert not detail["waiting"]
    seen = c.get(f"{C}/posts/{post['id']}/comments", headers=auth(b)).json()[-1]
    assert seen["author"]["nickname"] == FRESH_EAST and seen["author"]["where"] == "商家" and not seen["is_author"]
    assert seen["can_delete"] is False

    assert c.delete(f"{M}/comments/{first}", headers=east).status_code == 403, "居民的评论删不了"
    assert c.delete(f"{M}/posts/{post['id']}", headers=east).status_code == 403, "居民的帖子删不了"
    assert c.delete(f"{M}/comments/{mine['id']}", headers=east).status_code == 204
    assert c.get(f"{M}/posts/{post['id']}", headers=east).json()["waiting"]


def test_store_post_comments_and_delete(c, people):
    clear_today(ZHOU)
    zhou = owner(ZHOU)
    post = store_post(c, zhou, ZHOU, title="周末卤鸭脖买二送一").json()
    asked = c.post(f"{C}/posts/{post['id']}/comments", json={"body": "辣不辣？"}, headers=auth(people[2])).json()
    assert not asked[-1]["is_author"]
    detail = c.post(
        f"{M}/posts/{post['id']}/comments", json={"body": "有微辣和特辣", "reply_to": asked[-1]["id"]}, headers=zhou
    ).json()
    seen = c.get(f"{C}/posts/{post['id']}/comments", headers=auth(people[2])).json()
    assert seen[-1]["is_author"] and seen[-1]["reply_to_name"] == asked[-1]["author"]["nickname"]
    assert c.get(f"{M}/posts/{post['id']}", headers=owner("鲜多多生鲜")).status_code == 404, "别家商户看不到"
    assert detail["comments"] == 2
    assert c.delete(f"{M}/posts/{post['id']}", headers=zhou).status_code == 204
    assert c.get(f"{C}/posts/{post['id']}", headers=auth(people[2])).status_code == 404


def test_report_hides_store_post(c, people):
    clear_today(ZHOU)
    zhou = owner(ZHOU)
    post = store_post(c, zhou, ZHOU, title="今天的卤味").json()
    for r in people[:REPORT_HIDE_AT]:
        c.post(f"{C}/posts/{post['id']}/report", json={"reason": "ad"}, headers=auth(r))
    assert c.get(f"{C}/posts/{post['id']}", headers=auth(people[-1])).status_code == 404
    row = next(x for x in c.get(f"{M}/posts", headers=zhou).json()["items"] if x["id"] == post["id"])
    assert row["hidden"] == "report" and row["hidden_name"]

    with SessionLocal() as db:
        staff = Staff(username="cs-shop-community", name="客服", role="cs", password_hash="x")
        db.add(staff)
        db.commit()
        token = bearer(create_token(staff.id, staff.token_version))
        boss_name = db.scalar(
            select(MerchantUser.name)
            .join(Merchant, Merchant.id == MerchantUser.merchant_id)
            .where(Merchant.name == ZHOU, MerchantUser.role == "owner")
        )
    hidden = next(p for p in c.get(f"{C}/admin/posts", headers=token).json() if p["id"] == post["id"])
    assert hidden["author"]["nickname"] == ZHOU and hidden["author"]["where"] == "商家"
    assert hidden["author"]["name"] == boss_name
    assert c.post(f"{C}/admin/posts/{post['id']}/remove", headers=token).status_code == 200


def test_seeded_community(c, people, tmp_path, monkeypatch):
    """演示数据：有演示照片才灌；门店帖作者是店长，居民帖提到店；没回复的评论在商户端是「待回复」。灌完删掉，不影响别的测试。"""
    from app.seed import shop as seed

    monkeypatch.setattr(seed, "DEMO_PHOTOS_DIR", tmp_path / "none")
    with SessionLocal() as db:
        assert seed.seed_community(db, random.Random(1), utcnow()) == 0, "没有演示照片目录就不灌"
    monkeypatch.setattr(seed, "DEMO_PHOTOS_DIR", tmp_path)
    with SessionLocal() as db:
        assert seed.seed_community(db, random.Random(1), utcnow()) == 0, (
            "目录在但没放照片（compose 挂进来的空目录）也不灌"
        )
    for row in (*seed.STORE_POSTS, *seed.MENTIONS):
        (tmp_path / f"{row[4]}.jpg").write_bytes(jpeg(600, 800))
    monkeypatch.setattr(seed, "DEMO_PHOTOS_DIR", tmp_path)
    with SessionLocal() as db:
        n = seed.seed_community(db, random.Random(1), utcnow())
        db.commit()
        ids = list(db.scalars(select(CommunityPost.id).order_by(CommunityPost.id.desc()).limit(n)))
    try:
        assert n == len(seed.STORE_POSTS) + len(seed.MENTIONS)
        boss = owner("周记卤味")
        mine = c.get(f"{M}/posts", headers=boss).json()["items"]
        assert any(p["title"] == "周末卤鸭脖买二送一" and p["by_store"] and not p["waiting"] for p in mine)
        mention = next(
            p for p in c.get(f"{M}/posts", params={"who": "resident"}, headers=boss).json()["items"] if p["id"] in ids
        )
        assert mention["waiting"] and mention["comments"] == 1
        feed = c.get(f"{C}/posts", params={"store_id": sid(ZHOU)}, headers=auth(people[0])).json()["items"]
        assert {p["id"] for p in feed} >= {p["id"] for p in mine if p["id"] in ids}
    finally:
        with SessionLocal() as db:
            for pid in ids:
                community.remove(db, db.get(CommunityPost, pid))
            db.commit()


def test_seed_texts_pass_checks():
    """演示数据的帖子、评论也过违禁词（和真发帖同一张表），演示库里不出现发不出去的内容。"""
    from app.seed import shop as seed

    for row in (*seed.STORE_POSTS, *seed.MENTIONS):
        community.check_text(row[2], row[3], *(t for pair in row[6] for t in pair if t))
