"""居民看活动与报名（D-250）：物业在后台发的活动，居民能看到、能报名、满了报不上、能取消，报名后有站内信。

活动直接用库里的 Notice 造（后台发布走同一张表），这样测的是居民侧链路本身。
"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.notices import Notice, Signup
from app.security import create_resident_token
from app.timeutil import utcnow

c = TestClient(app)


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "活动链路楼"))
    if building is None:
        building = Building(name="活动链路楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=88)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"199{suffix}9", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


def make_activity(capacity: int, title: str = "亲子手工：兔子灯", published: bool = True) -> int:
    with SessionLocal() as db:
        start = utcnow() + timedelta(days=2)
        n = Notice(
            kind="activity",
            title=title,
            body="一起做兔子灯",
            place="小区活动室",
            start_at=start,
            end_at=start + timedelta(hours=2),
            capacity=capacity,
            published=published,
        )
        db.add(n)
        db.commit()
        return n.id


@pytest.fixture
def neighbors():
    with SessionLocal() as db:
        a, b = _family(db, "邻居甲"), _family(db, "邻居乙")
        db.commit()
        db.refresh(a)
        db.refresh(b)
        return a, b


def test_resident_sees_published_activity(neighbors):
    a, _ = neighbors
    nid = make_activity(capacity=10, title="可见活动")
    listed = c.get("/api/community/notices", headers=auth(a)).json()
    assert any(x["id"] == nid for x in listed)
    one = next(x for x in listed if x["id"] == nid)
    assert one["joined"] == 0 and one["full"] is False and one["signed"] is False


def test_unpublished_activity_is_hidden(neighbors):
    a, _ = neighbors
    nid = make_activity(capacity=10, title="草稿活动", published=False)
    listed = c.get("/api/community/notices", headers=auth(a)).json()
    assert all(x["id"] != nid for x in listed)
    assert c.get(f"/api/community/notices/{nid}", headers=auth(a)).status_code == 404


def test_signup_then_cancel(neighbors):
    a, _ = neighbors
    nid = make_activity(capacity=5)
    r = c.post(f"/api/community/notices/{nid}/signup", headers=auth(a))
    assert r.status_code == 200 and r.json()["already"] is False
    assert c.get(f"/api/community/notices/{nid}", headers=auth(a)).json()["joined"] == 1

    # 再点一次不重复占
    again = c.post(f"/api/community/notices/{nid}/signup", headers=auth(a))
    assert again.json()["already"] is True

    out = c.delete(f"/api/community/notices/{nid}/signup", headers=auth(a))
    assert out.status_code == 200 and out.json()["joined"] == 0
    with SessionLocal() as db:
        assert db.scalar(select(Signup).where(Signup.notice_id == nid)) is None


def test_full_activity_rejects(neighbors):
    a, b = neighbors
    nid = make_activity(capacity=1)
    assert c.post(f"/api/community/notices/{nid}/signup", headers=auth(a)).status_code == 200
    second = c.post(f"/api/community/notices/{nid}/signup", headers=auth(b))
    assert second.status_code == 409
    assert c.get(f"/api/community/notices/{nid}", headers=auth(b)).json()["full"] is True


def test_waitlist_promotes_on_cancel(neighbors):
    """满员后等候补，前面的人取消就把候补转正（D-319）。"""
    a, b = neighbors
    nid = make_activity(capacity=1)
    assert c.post(f"/api/community/notices/{nid}/signup", headers=auth(a)).status_code == 200
    joined = c.post(f"/api/community/notices/{nid}/signup?waitlist=true", headers=auth(b))
    assert joined.status_code == 200, joined.text
    assert joined.json()["waitlisted"] is True and joined.json()["ahead"] == 1
    before = c.get(f"/api/community/notices/{nid}", headers=auth(b)).json()
    assert "signups" not in before
    mine = c.get("/api/community/notices?mine=true", headers=auth(b)).json()
    assert [(r["id"], r["waitlisted"]) for r in mine] == [(nid, True)]
    assert before["waitlisted"] is True and before["ticket"] is None
    c.delete(f"/api/community/notices/{nid}/signup", headers=auth(a))
    after = c.get(f"/api/community/notices/{nid}", headers=auth(b)).json()
    messages = c.get("/api/community/messages", headers=auth(b)).json()["items"]
    assert sum(m["title"] == "候补转正了" for m in messages) == 1
    assert c.get("/api/community/notices?mine=true", headers=auth(a)).json() == []
    assert after["waitlisted"] is False
    assert after["ticket"] is not None and len(after["ticket"]) == 6


def test_notices_pagination(neighbors):
    """时间乱序、同时间及无时间的通知，用上一页末条 ID 翻页。"""
    a, _ = neighbors
    key = uuid4().hex
    ids = [make_activity(5, key) for _ in range(4)]
    with SessionLocal() as db:
        start = utcnow() + timedelta(days=2)
        for i, at in zip(ids, [None, start, start, start - timedelta(hours=1)], strict=True):
            n = db.get(Notice, i)
            n.start_at = at
            if at is None:
                n.kind = "notice"
        db.commit()
    url = f"/api/community/notices?kind=&q={key}&limit=2"
    first = c.get(url, headers=auth(a)).json()
    assert [x["id"] for x in first] == [ids[3], ids[1]]
    second = c.get(f"{url}&cursor={ids[1]}", headers=auth(a)).json()
    assert [x["id"] for x in second] == [ids[2], ids[0]]
    assert second[-1]["signup_open"] is False
    assert "signups" not in second[-1]
    assert c.get(f"{url}&cursor={ids[0]}", headers=auth(a)).json() == []
    assert c.post(f"/api/community/notices/{ids[0]}/signup?waitlist=true", headers=auth(a)).status_code == 400


def test_signup_lands_in_message_center(neighbors):
    a, _ = neighbors
    nid = make_activity(capacity=5, title="有通知的活动")
    c.post(f"/api/community/notices/{nid}/signup", headers=auth(a))

    box = c.get("/api/community/messages", headers=auth(a)).json()
    assert box["unread"] >= 1
    titles = [m["title"] for m in box["items"]]
    assert "报名成功" in titles

    first = box["items"][0]
    assert c.post(f"/api/community/messages/{first['id']}/read", headers=auth(a)).status_code == 200
    assert c.get("/api/community/messages?unread=true", headers=auth(a)).json()["unread"] == box["unread"] - 1


def test_signup_cutoff_before_start(neighbors):
    """开始前 2 小时内不能报名（D-323）。"""
    a, _ = neighbors
    with SessionLocal() as db:
        start = utcnow() + timedelta(minutes=30)
        n = Notice(
            kind="activity",
            title="马上开始的活动",
            body="x",
            place="活动室",
            start_at=start,
            end_at=start + timedelta(hours=2),
            capacity=10,
            published=True,
        )
        db.add(n)
        db.commit()
        nid = n.id
    assert c.post(f"/api/community/notices/{nid}/signup", headers=auth(a)).status_code == 409
    assert c.get(f"/api/community/notices/{nid}", headers=auth(a)).json()["signup_open"] is False
