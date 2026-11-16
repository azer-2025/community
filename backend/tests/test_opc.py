"""接单赚钱（D-124、D-140、D-144）：技能培训报名（名额、截止、取消时限）；开主页、审核（不通过要写原因、站内信）、主页只给已上线的看、帮过几次从需求帖现算、
推荐置顶（只有社区运营能开、只能推荐已上线的、有上限、排在最前）、邻居点名找手艺人发消息、后台接口只给社区运营；
共享空间、活动、扶持政策的接口已经去掉（D-140）。"""

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models.community import CommunityPost
from app.models.houses import Building, House, Resident
from app.models.opc import OpcStudio
from app.models.staff import Staff
from app.rules.opc import PINNED_MAX
from app.security import create_resident_token, create_token
from app.services import notify, opc
from app.timeutil import utcnow


@pytest.fixture(scope="module")
def people() -> dict[str, Resident]:
    with TestClient(app), SessionLocal() as db:
        building = Building(name="手艺测试楼")
        db.add(building)
        db.flush()
        rows = {}
        for i, key in enumerate(("me", "nb1", "nb2", "nb3")):
            house = House(building=building, unit="1", room=f"0{i + 1}01")
            db.add(house)
            db.flush()
            rows[key] = Resident(house=house, name=f"手艺人{key}", phone=f"1995566000{i}", activated=True)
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
    "name": "小林修家电",
    "field": "repair",
    "intro": "在家电厂干了 8 年维修，空调、洗衣机都能修。",
    "available": "周末全天",
    "services": [{"name": "空调清洗", "price": "50 元起"}, {"name": "装灯具", "price": ""}],
    "tags": ["老师傅", "老师傅", "当天上门"],
}


def test_studio_submit_review_and_visibility(c, people, staff_auth):
    me, nb1 = people["me"], people["nb1"]
    bad = c.put("/api/opc/studio", json=STUDIO | {"intro": "全网最低价"}, headers=auth(me))
    assert bad.status_code == 400 and "全网最低" in bad.json()["detail"]
    assert c.put("/api/opc/studio", json=STUDIO | {"services": []}, headers=auth(me)).status_code == 400
    assert c.put("/api/opc/studio", json=STUDIO | {"field": "x"}, headers=auth(me)).status_code == 400
    assert c.put("/api/opc/studio", json=STUDIO | {"available": "很" * 31}, headers=auth(me)).status_code == 400

    mine = c.put("/api/opc/studio", json=STUDIO, headers=auth(me)).json()
    assert (
        mine["status_name"] == "审核中" and mine["available"] == "周末全天" and mine["tags"] == ["老师傅", "当天上门"]
    ), "标签去重"
    sid = mine["id"]
    assert c.get("/api/opc/meta", headers=auth(me)).json()["mine"]["id"] == sid
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).status_code == 404, "审核中别人看不到"
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(me)).json()["mine"] is True
    assert sid not in [s["id"] for s in c.get("/api/opc/studios", headers=auth(nb1)).json()]

    # 后台：居民、非运营角色都调不了
    assert c.get("/api/opc/admin/studios", headers=auth(me)).status_code == 401
    assert c.get("/api/opc/admin/studios", headers=staff_auth["station"]).status_code == 403
    listed = c.get("/api/opc/admin/studios", headers=staff_auth["cs"]).json()
    assert listed["pinned_max"] == PINNED_MAX
    assert next(s for s in listed["items"] if s["id"] == sid)["resident"]["name"] == "手艺人me"

    review = f"/api/opc/admin/studios/{sid}/review"
    assert c.post(review, json={"approve": False}, headers=staff_auth["cs"]).status_code == 400, "不通过要写原因"
    rejected = c.post(review, json={"approve": False, "reason": "简介太短"}, headers=staff_auth["cs"]).json()
    assert rejected["status_name"] == "没通过" and rejected["reject_reason"] == "简介太短"
    assert c.post(review, json={"approve": True}, headers=staff_auth["cs"]).status_code == 409, "没通过的要先改再审"

    again = c.put("/api/opc/studio", json=STUDIO | {"intro": "补上了经历"}, headers=auth(me)).json()
    assert again["status"] == "pending" and again["reject_reason"] == ""
    approved = c.post(review, json={"approve": True}, headers=staff_auth["cs"]).json()
    assert approved["status_name"] == "已上线" and approved["days"] == 1
    with SessionLocal() as db:
        titles = [m.title for m in notify.sent_to(db, "opc", resident_id=me.id)]
    assert titles == ["「小林修家电」没通过审核", "「小林修家电」上线了"]

    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).json()
    assert shown["owner"]["where"] == "手艺测试楼 1 单元" and "status" not in shown, "别人看不到审核信息，也不露门牌号"
    assert sid in [s["id"] for s in c.get("/api/opc/studios?field=repair", headers=auth(nb1)).json()]
    assert sid not in [s["id"] for s in c.get("/api/opc/studios?field=edu", headers=auth(nb1)).json()]

    # 改了主页回到审核中，先不展示
    c.put("/api/opc/studio", json=STUDIO | {"name": "小林家电维修"}, headers=auth(me))
    assert c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).status_code == 404
    c.post(review, json={"approve": True}, headers=staff_auth["cs"])


def test_done_count_comes_from_solved_needs(c, people):
    me, nb1, nb2 = people["me"], people["nb1"], people["nb2"]
    with SessionLocal() as db:
        sid = db.query(OpcStudio).filter_by(resident_id=me.id).one().id
        before = opc.done_counts(db, [me.id]).get(me.id, 0)
        db.add_all(
            [
                CommunityPost(kind="help", resident_id=nb1.id, title="修空调", status="solved", helper_id=me.id),
                CommunityPost(kind="help", resident_id=nb2.id, title="装灯", status="taken", helper_id=me.id),
                CommunityPost(
                    kind="help", resident_id=nb2.id, title="违规的", status="solved", helper_id=me.id, hidden="staff"
                ),
            ]
        )
        db.commit()
    shown = c.get(f"/api/opc/studios/{sid}", headers=auth(nb1)).json()
    assert shown["done"] == before + 1, "只算已解决、没被隐藏的"


def test_pin_and_order(c, people, staff_auth, monkeypatch):
    me, nb1 = people["me"], people["nb1"]
    with SessionLocal() as db:
        sid = db.query(OpcStudio).filter_by(resident_id=me.id).one().id
        # 再开一家帮过更多次的，不推荐时它排在前面
        other = OpcStudio(
            resident_id=people["nb2"].id,
            name="帮过很多次",
            field="repair",
            intro="x",
            services=[{"name": "修", "price": ""}],
            status="approved",
            approved_at=utcnow(),
        )
        db.add(other)
        db.add_all(
            [
                CommunityPost(
                    kind="help", resident_id=nb1.id, title=f"修{i}", status="solved", helper_id=people["nb2"].id
                )
                for i in range(5)
            ]
        )
        pending = OpcStudio(
            resident_id=people["nb3"].id, name="审核中的", field="other", intro="x", services=[], status="pending"
        )
        db.add(pending)
        db.commit()
        oid, pid = other.id, pending.id
    ids = [s["id"] for s in c.get("/api/opc/studios", headers=auth(nb1)).json()]
    assert ids.index(oid) < ids.index(sid)

    pin = f"/api/opc/admin/studios/{sid}/pin"
    assert c.put(pin, json={"pinned": True}, headers=auth(me)).status_code == 401, "居民不能自己置顶"
    assert c.put(pin, json={"pinned": True}, headers=staff_auth["station"]).status_code == 403
    assert c.put(pin, json={"pinned": True}, headers=staff_auth["cs"]).json()["pinned"] is True
    got = c.get("/api/opc/studios", headers=auth(nb1)).json()
    assert got[0]["id"] == sid and got[0]["pinned"] is True, "推荐的排最前"
    assert next(s for s in got if s["id"] == oid)["pinned"] is False
    assert (
        c.put(f"/api/opc/admin/studios/{pid}/pin", json={"pinned": True}, headers=staff_auth["cs"]).status_code == 409
    )

    with SessionLocal() as db:
        now_pinned = db.query(OpcStudio).filter(OpcStudio.pinned_at.is_not(None)).count()
    monkeypatch.setattr(opc, "PINNED_MAX", now_pinned)
    full = c.put(f"/api/opc/admin/studios/{oid}/pin", json={"pinned": True}, headers=staff_auth["cs"])
    assert full.status_code == 409 and f"最多推荐 {now_pinned} 位" in full.json()["detail"]
    off = c.put(pin, json={"pinned": False}, headers=staff_auth["cs"]).json()
    assert off["pinned"] is False


def test_invite(c, people):
    me, nb1, nb2 = people["me"], people["nb1"], people["nb2"]
    with SessionLocal() as db:
        sid = db.query(OpcStudio).filter_by(resident_id=me.id).one().id
        post = CommunityPost(kind="help", resident_id=nb1.id, title="空调不制冷", help_kind="errand")
        taken = CommunityPost(kind="help", resident_id=nb1.id, title="装灯", help_kind="errand", status="taken")
        db.add_all([post, taken])
        db.commit()
        pid, tid = post.id, taken.id
    url = f"/api/opc/studios/{sid}/invite"
    assert c.post(url, json={"post_id": pid}, headers=auth(nb2)).status_code == 404, "别人的需求不能拿来点名"
    assert c.post(url, json={"post_id": tid}, headers=auth(nb1)).status_code == 409
    assert c.post(url, json={"post_id": pid}, headers=auth(me)).status_code == 400, "不用找自己"
    assert c.post(url, json={"post_id": pid}, headers=auth(nb1)).status_code == 204
    with SessionLocal() as db:
        got = notify.sent_to(db, "opc", resident_id=me.id)[-1]
    assert got.title == "有邻居找你帮忙：空调不制冷" and got.link == f"/s/community/post/{pid}"


def test_removed_endpoints(c, people):
    for path in ("/api/opc/spaces", "/api/opc/events", "/api/opc/policies"):
        assert c.get(path, headers=auth(people["me"])).status_code == 404
    meta = c.get("/api/opc/meta", headers=auth(people["me"])).json()
    assert set(meta["overview"]) == {"studios", "open_needs", "solved_this_month"}
    assert "slots" not in meta and "event_kinds" not in meta


# ---- 技能培训（D-144） ----


def _course(seats: int = 2, hours: float = 72) -> int:
    from datetime import timedelta

    from app.models.opc import OpcCourse

    with SessionLocal() as db:
        course = OpcCourse(
            title="测试课",
            field="repair",
            intro="讲修空调",
            teacher="老师",
            teacher_intro="",
            lessons=["第一节", "第二节"],
            price_fen=19900,
            seats=seats,
            mode="offline",
            place="活动室",
            starts_at=utcnow() + timedelta(hours=hours),
        )
        db.add(course)
        db.commit()
        return course.id


def test_course_enroll_and_cancel(c, people):
    cid = _course()
    me = auth(people["me"])
    item = next(x for x in c.get("/api/opc/courses", headers=me).json() if x["id"] == cid)
    assert (item["left"], item["mine"], item["price"], item["lesson_count"]) == (2, False, 199, 2)
    r = c.post(f"/api/opc/courses/{cid}/enroll", headers=me)
    assert r.status_code == 200 and r.json()["mine"] and r.json()["left"] == 1
    assert r.json()["lessons"] == ["第一节", "第二节"]
    assert c.post(f"/api/opc/courses/{cid}/enroll", headers=me).json()["left"] == 1  # 重复报不多占名额
    r = c.delete(f"/api/opc/courses/{cid}/enroll", headers=me)
    assert r.status_code == 200 and not r.json()["mine"] and r.json()["left"] == 2
    assert c.delete(f"/api/opc/courses/{cid}/enroll", headers=me).status_code == 400
    assert c.post(f"/api/opc/courses/{cid}/enroll", headers=me).json()["mine"]  # 取消了还能再报


def test_course_full(c, people):
    cid = _course(seats=1)
    assert c.post(f"/api/opc/courses/{cid}/enroll", headers=auth(people["nb1"])).status_code == 200
    r = c.post(f"/api/opc/courses/{cid}/enroll", headers=auth(people["nb2"]))
    assert r.status_code == 400 and "满" in r.json()["detail"]


def test_course_close_and_cancel_window(c, people):
    soon = _course(hours=1)  # 开课前 2 小时截止
    r = c.post(f"/api/opc/courses/{soon}/enroll", headers=auth(people["nb3"]))
    assert r.status_code == 400 and "截止" in r.json()["detail"]
    tomorrow = _course(hours=10)  # 能报，但 24 小时以内不能自己取消
    assert c.post(f"/api/opc/courses/{tomorrow}/enroll", headers=auth(people["nb3"])).json()["can_cancel"] is False
    r = c.delete(f"/api/opc/courses/{tomorrow}/enroll", headers=auth(people["nb3"]))
    assert r.status_code == 400 and "24 小时" in r.json()["detail"]
    assert c.get("/api/opc/courses/999999", headers=auth(people["nb3"])).status_code == 404
