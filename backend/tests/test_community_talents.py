"""邻居达人真跑通（D-249）：入驻 → 排班 → 预约锁档期 → 确认 → 完成；两人抢同一档期只有一个成功。"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models.houses import Building, House, Resident
from app.models.staff import Staff
from app.security import create_resident_token, create_token
from app.timeutil import utcnow

c = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def started_app():
    # 在建立测试审核员之前启动独立测试库，避免阻止其他用例初始化账号。
    with c:
        yield


def _family(db, name: str) -> Resident:
    building = db.scalar(select(Building).where(Building.name == "达人测试楼"))
    if building is None:
        building = Building(name="达人测试楼")
        db.add(building)
        db.flush()
    suffix = uuid4().hex[:6]
    house = House(building_id=building.id, unit=1, room=f"{name}-{suffix}", area=89)
    db.add(house)
    db.flush()
    r = Resident(name=name, phone=f"139{suffix}3", house_id=house.id, relation="业主", activated=True)
    db.add(r)
    db.flush()
    return r


def auth(r: Resident) -> dict:
    return {"Authorization": f"Bearer {create_resident_token(r.id, r.house_id)}"}


@pytest.fixture
def neighbors():
    with SessionLocal() as db:
        talent, a, b = _family(db, "老赵"), _family(db, "邻居甲"), _family(db, "邻居乙")
        db.commit()
        for x in (talent, a, b):
            db.refresh(x)
        return talent, a, b


def staff_auth(db) -> dict:
    """后台账号：达人审核现在只有物业管家能做。"""
    staff = db.scalar(select(Staff).where(Staff.username == "talent-review-test"))
    if staff is None:
        staff = Staff(username="talent-review-test", name="审核测试", role="manager", active=True, password_hash="x")
        db.add(staff)
        db.commit()
        db.refresh(staff)
    return {"Authorization": f"Bearer {create_token(staff.id, staff.token_version)}"}


def make_talent(owner) -> int:
    r = c.post(
        "/api/community/talents/apply",
        headers=auth(owner),
        json={
            "skills": ["housekeeping"],
            "intro": "保洁收纳 5 年",
            "price_fen": 5000,
            "price_unit": "次",
            "accepts_home": True,
        },
    )
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    with SessionLocal() as db:
        auth_staff = staff_auth(db)
    assert (
        c.post(f"/api/community/talents/{tid}/review", json={"ok": True}, headers=auth_staff).json()["status"]
        == "active"
    )
    from app.models.opc import OpcStudio

    with SessionLocal() as db:
        studio = db.scalar(select(OpcStudio).where(OpcStudio.resident_id == owner.id))
        assert studio.status == "approved" and studio.source_talent == tid
    return tid


def add_slot(owner, hours: int = 2) -> int:
    start = utcnow() + timedelta(days=1)
    r = c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=hours)).isoformat()}]},
    )
    assert r.status_code == 200, r.text
    tid = make_talent_id(owner)
    return c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]


def make_talent_id(owner) -> int:
    r = c.post(
        "/api/community/talents/apply",
        headers=auth(owner),
        json={"skills": ["housekeeping"], "price_fen": 5000},
    )
    return r.json()["id"]


def pay_order(buyer, order_id: int) -> dict:
    info = c.get(f"/api/community/talents/orders/{order_id}/payment", headers=auth(buyer)).json()
    assert info["need_pay"] and info["payment"]["prepay"]["mock_pay"], info
    paid = c.post(info["payment"]["prepay"]["mock_pay"], headers=auth(buyer))
    assert paid.status_code == 200, paid.text
    return c.get(f"/api/community/talents/orders/{order_id}/payment", headers=auth(buyer)).json()


def test_book_accept_done(neighbors):
    owner, a, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=1)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]

    booked = c.post(f"/api/community/talents/{tid}/book", headers=auth(a), json={"slot_id": slot_id})
    assert booked.status_code == 200, booked.text
    order_id = booked.json()["id"]
    # 档期被占住
    assert c.get(f"/api/community/talents/{tid}/slots").json()[0]["state"] == "held"
    assert c.post(f"/api/community/talents/orders/{order_id}/accept", headers=auth(owner)).status_code == 409
    pay_order(a, order_id)

    assert (
        c.post(f"/api/community/talents/orders/{order_id}/accept", headers=auth(owner)).json()["status"] == "accepted"
    )
    done = c.post(f"/api/community/talents/orders/{order_id}/done", headers=auth(owner))
    assert done.json()["status"] == "done"
    listed = c.get("/api/community/talents?skill=housekeeping")
    assert listed.status_code == 200, listed.text
    assert listed.json()[0]["service_count"] == 1


def test_two_people_race_one_slot(neighbors):
    owner, a, b = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=2)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]

    first = c.post(f"/api/community/talents/{tid}/book", headers=auth(a), json={"slot_id": slot_id})
    second = c.post(f"/api/community/talents/{tid}/book", headers=auth(b), json={"slot_id": slot_id})
    assert first.status_code == 200
    assert second.status_code == 409, second.text


def test_cannot_book_self(neighbors):
    owner, _, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=3)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    assert (
        c.post(f"/api/community/talents/{tid}/book", headers=auth(owner), json={"slot_id": slot_id}).status_code == 409
    )


def test_owner_can_manage_slots(neighbors):
    """达人自己能看档案、加档期、删空档期；被约走的删不了。"""
    owner, a, _ = neighbors
    tid = make_talent(owner)

    me = c.get("/api/community/talents/me", headers=auth(owner)).json()
    assert me["id"] == tid and me["status"] == "active"

    start = utcnow() + timedelta(days=4)
    added = c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    assert added.json()["added"] == 1

    slots = c.get(f"/api/community/talents/{tid}/slots", headers=auth(owner)).json()
    free = [s for s in slots if s["state"] == "free"]
    assert free
    slot_id = free[0]["id"]

    # 被约走之后不能删
    c.post(f"/api/community/talents/{tid}/book", headers=auth(a), json={"slot_id": slot_id})
    blocked = c.delete(f"/api/community/talents/me/slots/{slot_id}", headers=auth(owner))
    assert blocked.status_code == 409

    # 再排一个空的，能删
    start2 = utcnow() + timedelta(days=5)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start2.isoformat(), "end_at": (start2 + timedelta(hours=1)).isoformat()}]},
    )
    slots = c.get(f"/api/community/talents/{tid}/slots", headers=auth(owner)).json()
    spare = [s for s in slots if s["state"] == "free"][0]["id"]
    assert c.delete(f"/api/community/talents/me/slots/{spare}", headers=auth(owner)).status_code == 200


def test_buyer_cancel_frees_slot(neighbors):
    """买家取消预约后档期回到可约，达人不用处理。"""
    owner, a, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=6)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slots = c.get(f"/api/community/talents/{tid}/slots", headers=auth(a)).json()
    slot_id = [s for s in slots if s["state"] == "free"][0]["id"]
    order = c.post(
        f"/api/community/talents/{tid}/book", headers=auth(a), json={"slot_id": slot_id, "note": "周六上午"}
    ).json()

    assert c.post(f"/api/community/talents/orders/{order['id']}/cancel", headers=auth(a)).status_code == 200
    after = c.get(f"/api/community/talents/{tid}/slots", headers=auth(a)).json()
    assert [s for s in after if s["id"] == slot_id][0]["state"] == "free"
    # 达人再处理会被拒
    assert c.post(f"/api/community/talents/orders/{order['id']}/accept", headers=auth(owner)).status_code == 409


def test_order_chat_between_two_sides(neighbors):
    """预约双方能互发消息，第三个人看不到（D-289）。"""
    owner, buyer, other = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=1)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    oid = c.post(f"/api/community/talents/{tid}/book", headers=auth(buyer), json={"slot_id": slot_id}).json()["id"]
    assert (
        c.post(
            f"/api/community/talents/orders/{oid}/messages", headers=auth(buyer), json={"body": "师傅几点到？"}
        ).status_code
        == 200
    )
    assert (
        c.post(
            f"/api/community/talents/orders/{oid}/messages", headers=auth(owner), json={"body": "七点前到"}
        ).status_code
        == 200
    )
    rows = c.get(f"/api/community/talents/orders/{oid}/messages", headers=auth(buyer)).json()
    assert [r["body"] for r in rows] == ["师傅几点到？", "七点前到"]
    assert rows[0]["from_me"] is True and rows[1]["from_me"] is False
    assert c.get(f"/api/community/talents/orders/{oid}/messages", headers=auth(other)).status_code == 403


def test_order_price_snapshot(neighbors):
    """改价后历史订单金额不变（D-317）。"""
    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=1)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    booked = c.post(f"/api/community/talents/{tid}/book", headers=auth(buyer), json={"slot_id": slot_id}).json()
    assert booked["price_fen"] == 5000
    from app.models.community import CommunityTalent

    with SessionLocal() as db:
        talent = db.get(CommunityTalent, tid)
        talent.price_fen = 99900
        db.commit()
    rows = c.get("/api/community/talents/my", headers=auth(buyer)).json()["as_buyer"]
    mine = next(r for r in rows if r["id"] == booked["id"])
    assert mine["price_fen"] == 5000


def test_expiry_free_snapshot_and_notifications(neighbors):
    from app.models.community import CommunityTalent, CommunityTalentOrder, CommunityTalentSlot
    from app.services.community_talents import release_stale

    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    with SessionLocal() as db:
        t = db.get(CommunityTalent, tid)
        t.price_fen = 0
        start = utcnow() + timedelta(days=1)
        slot = CommunityTalentSlot(talent_id=tid, start_at=start, end_at=start + timedelta(hours=1))
        db.add(slot)
        db.commit()
        sid = slot.id
    url = "/api/community/talents"
    oid = c.post(f"{url}/{tid}/book", headers=auth(buyer), json={"slot_id": sid}).json()["id"]
    with SessionLocal() as db:
        db.get(CommunityTalent, tid).price_fen = 900
        db.get(CommunityTalentOrder, oid).created_at = utcnow() - timedelta(hours=1)
        db.commit()
        assert release_stale(db) >= 1
        assert release_stale(db) == 0
        assert db.get(CommunityTalentSlot, sid).state == "free"
    for person, role in [(owner, "as_talent"), (buyer, "as_buyer")]:
        order = c.get(f"{url}/my", headers=auth(person)).json()[role][0]
        assert order["status"] == "expired" and order["price_fen"] == 0
        inbox = c.get("/api/community/messages", headers=auth(person)).json()["items"]
        assert sum(m["title"] == "预约已过期" for m in inbox) == 1
    assert c.post(f"{url}/orders/{oid}/decline", headers=auth(owner)).status_code == 409


@pytest.mark.parametrize("sort", ["cheap", "expensive", "rating"])
def test_sorted_pages(neighbors, sort):
    from app.models.community import CommunityItem, CommunityTalent
    from app.services import community_items, community_talents

    key = uuid4().hex
    with SessionLocal() as db:
        for person, price in zip(neighbors, [20, 10, 20], strict=True):
            db.add(
                CommunityTalent(
                    resident_id=person.id, price_fen=price, rating_sum=30 - price, intro=key, status="active"
                )
            )
            db.add(CommunityItem(owner_id=person.id, title=key, price_fen=price))
        db.flush()
        for load in [community_talents.list_active, community_items.list_items]:
            if sort == "rating" and load == community_items.list_items:
                continue
            rows = load(db, q=key, sort=sort, limit=10)
            assert len(rows) == 3
            cursor = None
            for row in rows:
                page = load(db, q=key, sort=sort, limit=1, cursor=cursor)
                assert page == [row]
                cursor = row.id
            assert not load(db, q=key, sort=sort, limit=1, cursor=cursor)


def test_reapply_hides_orders_until_approved(neighbors):
    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    base = "/api/community/talents"
    start = utcnow() + timedelta(days=1)
    slot = {"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat()}]}
    assert c.post(base + "/me/slots", headers=auth(owner), json=slot).is_success
    sid = c.get(f"{base}/{tid}/slots").json()[0]["id"]
    oid = c.post(f"{base}/{tid}/book", headers=auth(buyer), json={"slot_id": sid}).json()["id"]
    assert (
        c.post(base + "/apply", headers=auth(owner), json={"skills": ["housekeeping"], "intro": "重新提交"}).json()[
            "status"
        ]
        == "pending"
    )
    assert not c.get(base + "/my", headers=auth(owner)).json()["as_talent"]
    assert c.get(base + "/my", headers=auth(buyer)).json()["as_buyer"]
    assert c.post(base + "/me/slots", headers=auth(owner), json=slot).status_code == 403
    assert c.get(f"{base}/orders/{oid}/messages", headers=auth(owner)).status_code == 403
    assert not c.post(f"{base}/orders/{oid}/accept", headers=auth(owner)).is_success
    with SessionLocal() as db:
        staff = staff_auth(db)
    assert any(x["id"] == tid for x in c.get(base + "/pending", headers=staff).json())
    assert c.post(f"{base}/{tid}/review", headers=staff, json={"ok": True}).is_success
    assert c.get(base + "/my", headers=auth(owner)).json()["as_talent"][0]["id"] == oid


def test_property_publication_and_checkin(neighbors):
    a, b, _ = neighbors
    with SessionLocal() as db:
        staff = staff_auth(db)
    for kind in ("notice", "activity"):
        form = {
            "kind": kind,
            "title": "物业联动验收",
            "capacity": 1,
            "published": True,
            "start_at": (utcnow() + timedelta(days=2)).isoformat(),
        }
        nid = c.post("/api/notices", headers=staff, json=form).json()["id"]
        url = f"/api/community/notices/{nid}"
        assert c.get("/api/community/notices?latest=true&kind=&limit=1", headers=auth(a)).json()[0]["id"] == nid
    assert c.post(url + "/signup", headers=auth(a)).is_success
    assert c.post(url + "/signup?waitlist=true", headers=auth(b)).is_success
    admin = f"/api/notices/{nid}/signups"
    assert [x["waitlisted"] for x in c.get(admin, headers=staff).json()] == [False, True]
    assert c.post(f"{admin}/{b.id}/checkin", headers=staff).status_code == 409
    assert c.delete(url + "/signup", headers=auth(a)).is_success
    assert c.post(f"{admin}/{b.id}/checkin", headers=staff).is_success
    assert c.get(url, headers=auth(b)).json()["checked_in"]
    assert c.delete(url + "/signup", headers=auth(b)).status_code == 409


def test_talent_payment_gate_and_cancel_refund(neighbors):
    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=2)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    order = c.post(f"/api/community/talents/{tid}/book", headers=auth(buyer), json={"slot_id": slot_id}).json()
    assert c.post(f"/api/community/talents/orders/{order['id']}/accept", headers=auth(owner)).status_code == 409
    pay_order(buyer, order["id"])
    assert (
        c.post(f"/api/community/talents/orders/{order['id']}/accept", headers=auth(owner)).json()["status"]
        == "accepted"
    )
    cancelled = c.post(f"/api/community/talents/orders/{order['id']}/cancel", headers=auth(buyer))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    row = next(
        row
        for row in c.get("/api/community/talents/my", headers=auth(buyer)).json()["as_buyer"]
        if row["id"] == order["id"]
    )
    assert row["pay_status"] == "refunded"
    assert c.get(f"/api/community/talents/{tid}/slots").json()[0]["state"] == "free"


def test_talent_decline_refunds(neighbors):
    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=2)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    order = c.post(f"/api/community/talents/{tid}/book", headers=auth(buyer), json={"slot_id": slot_id}).json()
    pay_order(buyer, order["id"])
    declined = c.post(f"/api/community/talents/orders/{order['id']}/decline", headers=auth(owner))
    assert declined.status_code == 200, declined.text
    assert declined.json()["pay_status"] == "refunded"
    assert c.get(f"/api/community/talents/{tid}/slots").json()[0]["state"] == "free"


def test_stale_paid_booking_refunds(neighbors):
    owner, buyer, _ = neighbors
    tid = make_talent(owner)
    start = utcnow() + timedelta(days=2)
    c.post(
        "/api/community/talents/me/slots",
        headers=auth(owner),
        json={"slots": [{"start_at": start.isoformat(), "end_at": (start + timedelta(hours=2)).isoformat()}]},
    )
    slot_id = c.get(f"/api/community/talents/{tid}/slots").json()[0]["id"]
    order = c.post(f"/api/community/talents/{tid}/book", headers=auth(buyer), json={"slot_id": slot_id}).json()
    pay_order(buyer, order["id"])
    from app.models.community import CommunityTalentOrder
    from app.services import community_talents as svc

    with SessionLocal() as db:
        row = db.get(CommunityTalentOrder, order["id"])
        row.created_at = utcnow() - timedelta(minutes=31)
        db.commit()
    with SessionLocal() as db:
        assert svc.release_stale(db, utcnow()) >= 1
    row = next(
        row
        for row in c.get("/api/community/talents/my", headers=auth(buyer)).json()["as_buyer"]
        if row["id"] == order["id"]
    )
    assert row["status"] == "expired" and row["pay_status"] == "refunded"
    assert c.get(f"/api/community/talents/{tid}/slots").json()[0]["state"] == "free"
