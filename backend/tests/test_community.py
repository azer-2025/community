"""邻里社区（D-118）：发帖（照片压图、违禁词）、列表翻页、点赞收藏、评论、举报隐藏、求助（急事转走、我来帮、
私信只有两个人看得到、选人、解决感谢积分）、照片复核、后台邻里审核、名字显示不露门牌号。"""

import io

import httpx
import pytest
from community_fixtures import FILES, fake_storage, jpeg, upload
from fastapi.testclient import TestClient
from PIL import Image

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityPost, CommunityProfile
from app.models.houses import Building, House, Resident
from app.models.staff import Staff
from app.rules.community import REPORT_HIDE_AT, THANKS_POINTS
from app.security import create_resident_token, create_token
from app.services import community


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="邻里测试楼")
        db.add(building)
        db.flush()
        rows = {}
        for i, key in enumerate(("me", "nb1", "nb2", "nb3", "nb4")):
            house = House(building=building, unit=str(i % 2 + 1), room=f"0{i + 1}02")
            db.add(house)
            db.flush()
            rows[key] = Resident(house=house, name=f"邻居{key}", phone=f"1993344000{i}", activated=True)
            db.add(rows[key])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


@pytest.fixture
def c(monkeypatch):
    fake_storage(monkeypatch)
    kicks = []
    monkeypatch.setattr(community, "kick_image_check", lambda: kicks.append(1))
    with TestClient(app) as client_:
        client_.kicks = kicks
        yield client_


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def note(c, who, title="周末去江滩放风筝", n=2, topic="life") -> dict:
    ids = [upload(c, "/api/community/uploads", auth(who), jpeg(1200 + i * 10, 1600)) for i in range(n)]
    r = c.post(
        "/api/community/posts",
        json={"kind": "note", "title": title, "body": "天气好，孩子玩得开心", "topic": topic, "file_ids": ids},
        headers=auth(who),
    )
    assert r.status_code == 200, r.text
    return r.json()


def help_post(c, who, title="谁家有人字梯借一下", body="换个灯泡，用完就还") -> dict:
    r = c.post(
        "/api/community/posts",
        json={"kind": "help", "title": title, "body": body, "help_kind": "borrow"},
        headers=auth(who),
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_post_with_photos(c, people):
    me = people["me"]
    post = note(c, me)
    assert post["topic_name"] == "日常" and len(post["images"]) == 2 and post["mine"]
    assert (post["images"][0]["w"], post["images"][0]["h"]) == (1200, 1600)
    large = Image.open(io.BytesIO(FILES[post["images"][0]["url"].removeprefix("mem://")]))
    assert large.format == "WEBP" and max(large.size) == 1600
    assert post["author"]["where"] == "邻里测试楼 1 单元", "显示楼栋单元，不露门牌号"
    assert "0102" not in str(post) and me.phone not in str(post)
    assert c.kicks, "有照片的帖子要叫后台复核"
    with SessionLocal() as db:
        assert db.get(CommunityPost, post["id"]).image_check == "pending"


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"kind": "note", "title": "好看", "topic": "life", "file_ids": []}, "至少配一张照片"),
        ({"kind": "note", "title": "好看", "topic": "x", "file_ids": [1]}, "请选一个话题"),
        ({"kind": "help", "title": "借梯子", "help_kind": "x"}, "请选一个需求分类"),
        ({"kind": "help", "title": "全网最低价出售", "help_kind": "other"}, "有不能发的词：全网最低"),
    ],
)
def test_post_rejected(c, people, body, detail):
    r = c.post("/api/community/posts", json=body, headers=auth(people["me"]))
    assert r.status_code == 400 and detail in r.json()["detail"]


@pytest.mark.parametrize(("text", "where"), [("厨房漏水了谁会修", "repair"), ("我妈在楼下摔倒了", "sos")])
def test_urgent_help_redirected(c, people, text, where):
    r = c.post(
        "/api/community/posts", json={"kind": "help", "title": text, "help_kind": "errand"}, headers=auth(people["me"])
    )
    assert r.status_code == 409 and "急事" in r.json()["detail"]
    check = c.post("/api/community/help/check", json={"title": text}, headers=auth(people["me"])).json()
    assert check["urgent"] == where and check["message"] == r.json()["detail"]


def test_feed_paging_and_topic(c, people):
    first = [note(c, people["nb1"], f"晒娃 {i}", n=1, topic="kids")["id"] for i in range(3)]
    page = c.get("/api/community/posts", params={"topic": "kids"}, headers=auth(people["me"])).json()
    assert [i["id"] for i in page["items"]][:3] == first[::-1], "最新的在前"
    assert all(i["topic"] == "kids" for i in page["items"])
    assert page["items"][0]["cover"]["w"] == 1200
    older = c.get(
        "/api/community/posts", params={"topic": "kids", "before": first[-1]}, headers=auth(people["me"])
    ).json()
    assert first[-1] not in [i["id"] for i in older["items"]]


def test_like_fav_counted_once(c, people):
    post = note(c, people["nb1"], n=1)
    for _ in range(2):
        r = c.put(f"/api/community/posts/{post['id']}/like", json={"on": True}, headers=auth(people["me"]))
    assert r.json() == {"likes": 1, "favs": 0, "liked": True, "faved": False}
    c.put(f"/api/community/posts/{post['id']}/fav", json={"on": True}, headers=auth(people["me"]))
    favs = c.get("/api/community/favorites", headers=auth(people["me"])).json()["items"]
    assert favs[0]["id"] == post["id"] and favs[0]["faved"]
    r = c.put(f"/api/community/posts/{post['id']}/like", json={"on": False}, headers=auth(people["me"]))
    assert r.json()["likes"] == 0


def test_comments_and_reply(c, people):
    post = note(c, people["nb1"], n=1)
    pid = post["id"]
    c.post(f"/api/community/posts/{pid}/comments", json={"body": "拍得真好"}, headers=auth(people["me"]))
    rows = c.get(f"/api/community/posts/{pid}/comments", headers=auth(people["nb1"])).json()
    rows = c.post(
        f"/api/community/posts/{pid}/comments",
        json={"body": "谢谢", "reply_to": rows[0]["id"]},
        headers=auth(people["nb1"]),
    ).json()
    assert rows[1]["is_author"] and rows[1]["reply_to_name"] == rows[0]["author"]["nickname"]
    assert c.get(f"/api/community/posts/{pid}", headers=auth(people["me"])).json()["comments"] == 2
    other = c.delete(f"/api/community/comments/{rows[1]['id']}", headers=auth(people["nb2"]))
    assert other.status_code == 403
    assert c.delete(f"/api/community/comments/{rows[0]['id']}", headers=auth(people["nb1"])).status_code == 204, (
        "帖子作者能删自己帖子下的评论"
    )


def test_reports_hide_post(c, people):
    post = note(c, people["me"], "出闲置婴儿车", n=1, topic="idle")
    pid = post["id"]
    assert (
        c.post(f"/api/community/posts/{pid}/report", json={"reason": "ad"}, headers=auth(people["me"])).status_code
        == 400
    )
    for i, who in enumerate(("nb1", "nb1", "nb2", "nb3")):
        r = c.post(f"/api/community/posts/{pid}/report", json={"reason": "ad"}, headers=auth(people[who])).json()
        assert r["hidden"] == (i >= REPORT_HIDE_AT), "同一人举报两次只算一次"
    assert c.get(f"/api/community/posts/{pid}", headers=auth(people["nb4"])).status_code == 404
    assert c.get(f"/api/community/posts/{pid}", headers=auth(people["me"])).json()["hidden"] == "report", (
        "作者自己还看得到，知道被隐藏了"
    )
    ids = [i["id"] for i in c.get("/api/community/posts", headers=auth(people["nb4"])).json()["items"]]
    assert pid not in ids

    with SessionLocal() as db:
        staff = Staff(username="cs-community", name="客服", role="cs", password_hash="x")
        db.add(staff)
        db.commit()
        token = {"Authorization": f"Bearer {create_token(staff.id, staff.token_version)}"}
    hidden = c.get("/api/community/admin/posts", headers=token).json()
    row = next(p for p in hidden if p["id"] == pid)
    assert row["reports"].count("广告推销") == 3 and row["author"]["name"] == "邻居me"
    assert c.get("/api/community/admin/posts", headers=auth(people["me"])).status_code == 401
    assert c.post(f"/api/community/admin/posts/{pid}/restore", headers=token).status_code == 200
    assert c.get(f"/api/community/posts/{pid}", headers=auth(people["nb4"])).status_code == 200


def test_help_flow_with_thanks(c, people):
    me, nb1, nb2 = people["me"], people["nb1"], people["nb2"]
    post = help_post(c, me)
    pid = post["id"]
    assert post["status_name"] == "待接单" and post["help_kind_name"] == "借东西"
    assert c.post(f"/api/community/posts/{pid}/offer", headers=auth(me)).status_code == 400
    t1 = c.post(f"/api/community/posts/{pid}/offer", headers=auth(nb1)).json()
    t2 = c.post(f"/api/community/posts/{pid}/offer", headers=auth(nb2)).json()
    assert c.post(f"/api/community/posts/{pid}/offer", headers=auth(nb1)).json()["id"] == t1["id"], "点两次是同一条"
    c.post(f"/api/community/threads/{t1['id']}/messages", json={"body": "我家有，几楼？"}, headers=auth(nb1))
    assert c.get("/api/community/meta", headers=auth(me)).json()["me"]["unread"] == 1
    thread = c.get(f"/api/community/threads/{t1['id']}", headers=auth(me)).json()
    assert thread["me_is_asker"] and thread["messages"][0]["body"] == "我家有，几楼？"
    assert c.get("/api/community/meta", headers=auth(me)).json()["me"]["unread"] == 0, "看过就已读"
    assert c.get(f"/api/community/threads/{t1['id']}", headers=auth(nb2)).status_code == 404, "别人的私信看不到"
    assert me.phone not in str(thread) and nb1.phone not in str(thread)

    detail = c.get(f"/api/community/posts/{pid}", headers=auth(me)).json()
    assert [o["id"] for o in detail["offers"]] == [t1["id"], t2["id"]]
    assert "offers" not in c.get(f"/api/community/posts/{pid}", headers=auth(nb2)).json(), "来帮的人看不到别人"

    bad = c.post(f"/api/community/posts/{pid}/status", json={"to": "solved", "thank": True}, headers=auth(nb1))
    assert bad.status_code == 403
    taken = c.post(f"/api/community/posts/{pid}/status", json={"to": "taken", "offer_id": t1["id"]}, headers=auth(me))
    assert taken.json()["status_name"] == "有人接了" and taken.json()["helper"]["id"] == nb1.id
    done = c.post(f"/api/community/posts/{pid}/status", json={"to": "solved", "thank": True}, headers=auth(me)).json()
    assert done["status_name"] == "已解决" and done["thanked"]
    assert c.get("/api/community/meta", headers=auth(nb1)).json()["me"]["points"] == THANKS_POINTS
    again = c.post(f"/api/community/posts/{pid}/status", json={"to": "open"}, headers=auth(me))
    assert again.status_code == 409


def test_help_filters_by_status(c, people):
    post = help_post(c, people["nb3"], "帮忙收个快递", "下午不在家")
    items = c.get("/api/community/posts", params={"kind": "help", "status": "open"}, headers=auth(people["me"])).json()[
        "items"
    ]
    assert post["id"] in [i["id"] for i in items] and all(i["status"] == "open" for i in items)
    assert items[0]["excerpt"]


def test_profile_nickname_and_anon(c, people):
    me = people["me"]
    r = c.put("/api/community/me", json={"nickname": "三楼王姐", "name_show": "anon"}, headers=auth(me))
    assert (r.json()["nickname"], r.json()["where"]) == ("三楼王姐", "邻居")
    post = note(c, me, n=1)
    assert post["author"]["where"] == "邻居"
    assert c.put("/api/community/me", json={"nickname": "第一名"}, headers=auth(me)).status_code == 400
    c.put("/api/community/me", json={"name_show": "unit"}, headers=auth(me))


def test_delete_own_post_only(c, people):
    post = note(c, people["me"], n=1)
    assert c.delete(f"/api/community/posts/{post['id']}", headers=auth(people["nb1"])).status_code == 403
    assert c.delete(f"/api/community/posts/{post['id']}", headers=auth(people["me"])).status_code == 204
    assert c.get(f"/api/community/posts/{post['id']}", headers=auth(people["me"])).status_code == 404


def test_image_check_hides_bad_photo(c, people, monkeypatch):
    good = note(c, people["nb1"], "小区的银杏黄了", n=1)
    bad = note(c, people["nb2"], "加我微信买菜", n=2)
    seen = []

    def judge(http, db, data):
        seen.append(len(data))
        return "带二维码广告" if len(seen) == 3 else ""

    monkeypatch.setattr(community, "judge", judge)
    monkeypatch.setattr(community.ai, "new_http", httpx.Client)
    with SessionLocal() as db:
        for p in db.query(CommunityPost).filter(CommunityPost.image_check == "pending"):
            if p.id not in (good["id"], bad["id"]):
                p.image_check = "ok"
        db.commit()
    assert community.check_all() == 2
    with SessionLocal() as db:
        assert db.get(CommunityPost, good["id"]).image_check == "ok"
        b = db.get(CommunityPost, bad["id"])
        assert (b.image_check, b.hidden) == ("bad", "image")


def test_nickname_default(people):
    with SessionLocal() as db:
        r = db.get(Resident, people["nb4"].id)
        p = community.profile_of(db, r)
        assert p.nickname.startswith("邻居") and len(p.nickname) == 6
        assert db.query(CommunityProfile).filter_by(resident_id=r.id).count() == 1
