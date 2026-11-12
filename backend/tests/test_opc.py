"""社区 OPC（D-124）：入驻提交、审核（不通过要写原因、站内信）、主页只给已入驻的看、完成需求数从需求帖现算、
共享空间预约（满了、重复、过点、超出天数、同时上限、临近不能取消）、活动报名（满了、重复、开始后不能动）、
扶持政策从惠民政策库挑、后台接口只给社区运营。"""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityPost
from app.models.houses import Building, House, Resident
from app.models.opc import OpcEvent, OpcSpace, OpcStudio
from app.models.policy import Policy
from app.models.staff import Staff
from app.rules.opc import BOOK_ACTIVE_MAX, BOOK_DAYS
from app.security import create_resident_token, create_token
from app.services import notify, opc
from app.timeutil import cn_date, utcnow


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="OPC 测试楼")
        db.add(building)
        db.flush()
        rows = {}
        for i, key in enumerate(("me", "nb1", "nb2", "nb3")):
            house = House(building=building, unit="1", room=f"0{i + 1}01")
            db.add(house)
            db.flush()
            rows[key] = Resident(house=house, name=f"主理人{key}", phone=f"1995566000{i}", activated=True)
            db.add(rows[key])
        db.commit()
        for r in rows.values():
            db.refresh(r)
        db.expunge_all()
        return rows


@pytest.fixture(scope="module")
def staff_auth() -> dict[str, dict[str, str]]:
    with SessionLocal() as db:
        out = {}
        for role in ("cs", "station"):
            s = Staff(username=f"opc-{role}", name="运营", role=role, password_hash="x")
            db.add(s)
            db.commit()
            out[role] = {"Authorization": f"Bearer {create_token(s.id, s.token_version)}"}
        return out


@pytest.fixture
def c():
    with TestClient(app) as client_:
        yield client_


def auth(r: Resident) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


STUDIO = {
    "name": "小林设计",
    "field": "design",
    "intro": "做了 8 年平面设计，海报、logo 都接。",
    "services": [{"name": "海报设计", "price": "200 元起"}, {"name": "Logo", "price": ""}],
    "tags": ["改到满意", "改到满意", "当天出稿"],
}


def test_studio_submit_review_and_visibility(c, people, staff_auth):
    me, nb1 = people["me"], people["nb1"]
    bad = c.put("/api/opc/studio", json=STUDIO | {"intro": "全网最低价"}, headers=auth(me))
    assert bad.status_code == 400 and "全网最低" in bad.json()["detail"]
    assert c.put("/api/opc/studio", json=STUDIO | {"services": []}, headers=auth(me)).status_code == 400
    assert c.put("/api/opc/studio", json=STUDIO | {"field": "x"}, headers=auth(me)).status_code == 400

    mine = c.put("/api/opc/studio", json=STUDIO, headers=auth(me)).json()
    assert mine["status_name"] == "审核中" and mine["tags"] == ["改到满意", "当天出稿"], "标签去重"
    sid = mine["id"]
    assert c.get("/api/opc/meta", headers=auth(me)).json()["mine"]["id"] == sid
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).status_code == 404, "审核中别人看不到"
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(me)).json()["mine"] is True
    assert sid not in [s["id"] for s in c.get("/api/opc/studios", headers=auth(nb1)).json()]

    # 后台：居民、非运营角色都调不了
    assert c.get("/api/opc/admin/studios", headers=auth(me)).status_code == 401
    assert c.get("/api/opc/admin/studios", headers=staff_auth["station"]).status_code == 403
    listed = c.get("/api/opc/admin/studios", headers=staff_auth["cs"]).json()
    assert next(s for s in listed if s["id"] == sid)["resident"]["name"] == "主理人me"

    review = f"/api/opc/admin/studios/{sid}/review"
    assert c.post(review, json={"approve": False}, headers=staff_auth["cs"]).status_code == 400, "不通过要写原因"
    rejected = c.post(review, json={"approve": False, "reason": "简介太短"}, headers=staff_auth["cs"]).json()
    assert rejected["status_name"] == "没通过" and rejected["reject_reason"] == "简介太短"
    assert c.post(review, json={"approve": True}, headers=staff_auth["cs"]).status_code == 409, "没通过的要先改再审"

    again = c.put("/api/opc/studio", json=STUDIO | {"intro": "补上了经历"}, headers=auth(me)).json()
    assert again["status"] == "pending" and again["reject_reason"] == ""
    approved = c.post(review, json={"approve": True}, headers=staff_auth["cs"]).json()
    assert approved["status_name"] == "已入驻" and approved["days"] == 1
    with SessionLocal() as db:
        titles = [m.title for m in notify.sent_to(db, "opc", resident_id=me.id)]
    assert titles == ["「小林设计」入驻没通过", "「小林设计」已入驻社区OPC"]

    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).json()
    assert shown["owner"]["where"] == "OPC 测试楼 1 单元" and "status" not in shown, "别人看不到审核信息，也不露门牌号"
    assert sid in [s["id"] for s in c.get("/api/opc/studios?field=design", headers=auth(nb1)).json()]
    assert sid not in [s["id"] for s in c.get("/api/opc/studios?field=dev", headers=auth(nb1)).json()]

    # 改了主页回到审核中，先不展示
    c.put("/api/opc/studio", json=STUDIO | {"name": "小林设计工作室"}, headers=auth(me))
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).status_code == 404
    c.post(review, json={"approve": True}, headers=staff_auth["cs"])


def test_done_count_comes_from_solved_needs(c, people):
    me, nb1, nb2 = people["me"], people["nb1"], people["nb2"]
    with SessionLocal() as db:
        sid = db.query(OpcStudio).filter_by(resident_id=me.id).one().id
        before = opc.done_counts(db, [me.id]).get(me.id, 0)
        db.add_all(
            [
                CommunityPost(kind="help", resident_id=nb1.id, title="做海报", status="solved", helper_id=me.id),
                CommunityPost(kind="help", resident_id=nb2.id, title="做名片", status="taken", helper_id=me.id),
                CommunityPost(
                    kind="help", resident_id=nb2.id, title="违规的", status="solved", helper_id=me.id, hidden="staff"
                ),
            ]
        )
        db.commit()
    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).json()
    assert shown["done"] == before + 1, "只算已解决、没被隐藏的"


@pytest.fixture
def spaces():
    with SessionLocal() as db:
        desk = OpcSpace(name="测试工位", kind="desk", seats=2)
        room = OpcSpace(name="测试会议室", kind="room", seats=6)
        db.add_all([desk, room])
        db.commit()
        return desk.id, room.id


def test_booking_rules(c, people, spaces):
    desk, room = spaces
    me, nb1, nb2, nb3 = people["me"], people["nb1"], people["nb2"], people["nb3"]
    tomorrow = (cn_date(utcnow()) + timedelta(days=1)).isoformat()

    def book(who, space, day=tomorrow, slot="am"):
        return c.post("/api/opc/bookings", json={"space_id": space, "day": day, "slot": slot}, headers=auth(who))

    assert book(me, room).status_code == 200
    assert book(me, room).json()["detail"] == "这个时段你已经约了"
    assert book(nb1, room).json()["detail"] == "这个时段约满了，换一个时段", "会议室一个时段一人"
    assert book(nb1, desk).status_code == 200 and book(nb2, desk).status_code == 200
    assert book(nb3, desk).status_code == 409, "工位按座位数"
    far = (cn_date(utcnow()) + timedelta(days=BOOK_DAYS)).isoformat()
    assert book(nb3, room, day=far).status_code == 400
    assert book(nb3, room, slot="night").status_code == 400

    got = c.get("/api/opc/spaces", headers=auth(me)).json()
    mine_room = next(s for s in got["spaces"] if s["id"] == room)
    am = next(d for d in mine_room["days"] if d["day"] == tomorrow)["slots"][0]
    assert am["left"] == 0 and am["mine"] is not None
    assert [b["space"]["id"] for b in got["mine"]] == [room]

    for slot in ("pm", "eve"):
        assert book(me, room, slot=slot).status_code == 200
    assert len(got["mine"]) + 2 == BOOK_ACTIVE_MAX
    assert "同时最多" in book(me, desk, slot="eve").json()["detail"]

    booking_id = am["mine"]
    assert c.delete(f"/api/opc/bookings/{booking_id}", headers=auth(nb1)).status_code == 404, "别人的取消不了"
    assert c.delete(f"/api/opc/bookings/{booking_id}", headers=auth(me)).status_code == 204
    assert book(nb1, room).status_code == 200, "取消后位子空出来"


def test_booking_time_limits(people, spaces):
    desk, _ = spaces
    day = date(2026, 12, 1)
    at_830 = datetime(2026, 12, 1, 0, 30, tzinfo=UTC).replace(tzinfo=None)  # 北京时间 8:30
    with SessionLocal() as db:
        me = db.get(Resident, people["nb3"].id)
        b = opc.book(db, me, desk, day, "am", at_830 - timedelta(hours=1))
        with pytest.raises(HTTPException) as e:
            opc.cancel_booking(db, me, b.id, at_830)
        assert e.value.status_code == 409, "9 点开始，8:30 离开始不到 60 分钟"
        with pytest.raises(HTTPException) as e:
            opc.book(db, me, desk, day, "am", at_830 + timedelta(hours=1))
        assert e.value.detail == "这个时段已经开始了，约后面的吧"
        opc.cancel_booking(db, me, b.id, at_830 - timedelta(hours=1))


def test_events(c, people):
    me, nb1, nb2 = people["me"], people["nb1"], people["nb2"]
    now = utcnow()
    with SessionLocal() as db:
        e = OpcEvent(
            title="测试沙龙",
            kind="salon",
            starts_at=now + timedelta(days=1),
            ends_at=now + timedelta(days=1, hours=2),
            place="洽谈室",
            host="运营",
            capacity=2,
        )
        db.add(e)
        db.commit()
        eid = e.id
    url = f"/api/opc/events/{eid}/signup"
    got = c.post(url, headers=auth(me)).json()
    mine = next(x for x in got if x["id"] == eid)
    assert mine["mine"] is True and mine["signed"] == 1 and mine["kind_name"] == "沙龙"
    assert c.post(url, headers=auth(me)).json()["detail"] == "你已经报过名了"
    c.post(url, headers=auth(nb1))
    assert c.post(url, headers=auth(nb2)).json()["detail"] == "报名满了，下次早点来"
    left = c.delete(url, headers=auth(me)).json()
    assert next(x for x in left if x["id"] == eid)["signed"] == 1
    assert c.delete(url, headers=auth(me)).status_code == 404
    with SessionLocal() as db:
        with pytest.raises(HTTPException) as err:
            opc.signup(db, db.get(Resident, nb2.id), eid, now + timedelta(days=1, minutes=5))
        assert err.value.detail == "活动已经开始了"


def test_policies_picked_from_library(c, people):
    with SessionLocal() as db:
        base = dict(
            audience="居民",
            topic="就业",
            summary="一句话",
            eligibility="",
            benefit="",
            effective_from=date(2026, 1, 1),
            region="汉阳区",
            issuer="人社局",
            source="S01",
            url="https://example.com",
            validity="现行有效",
            compiled_by="甲",
            compiled_on=date(2026, 11, 1),
        )
        db.add_all(
            [
                Policy(code="OPC01", name="一次性创业补贴", status="上架", **base),
                Policy(code="OPC02", name="灵活就业社保补贴", status="草稿", **base),
                Policy(code="OPC03", name="高龄津贴", status="上架", **base),
                Policy(code="OPC04", name="稳岗补贴", status="上架", **base | {"audience": "企业", "summary": "创业"}),
            ]
        )
        db.commit()
    codes = [p["code"] for p in c.get("/api/opc/policies", headers=auth(people["me"])).json()]
    assert "OPC01" in codes and not {"OPC02", "OPC03", "OPC04"} & set(codes)
