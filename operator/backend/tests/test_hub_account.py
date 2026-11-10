"""居民端的居民在运营端的账户（D-212）：第一次来开户、按中台编号认人；会员折扣、营销券按这个账户算；不参与模拟。"""

import random
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import growth, market, sat
from app.config import OPEN_TOKEN
from app.db import SessionLocal
from app.fulfil import FlowError
from app.models import Coupon, Membership, Promo, Resident, Survey
from app.timeutil import cn_date, utcnow

HUB = {"Authorization": f"Bearer {OPEN_TOKEN}"}
COMMUNITY = "澍园小区"


def _me(hub_id: int, **kw) -> dict:
    return {
        "community": COMMUNITY,
        "resident_id": hub_id,
        "resident": "曾桂英",
        "phone": "138****1234",
        "address": "1栋1单元0101",
        **kw,
    }


def _visit(client, hub_id: int, **kw) -> dict:
    r = client.post("/api/open/residents", headers=HUB, json=_me(hub_id, **kw))
    assert r.status_code == 200, r.text
    return r.json()


def _account(db, hub_id: int) -> Resident:
    return db.scalar(select(Resident).where(Resident.hub_id == hub_id))


def _promo(db, kind: str = "cut", **kw) -> Promo:
    """一场正在核销的券活动（直接建，不走审批）"""
    today = cn_date(utcnow())
    args = {
        "no": f"YX-T{db.scalar(select(Promo.id).order_by(Promo.id.desc()).limit(1)) or 0}",
        "name": "测试满减券" if kind == "cut" else "金卡体验卡",
        "kind": kind,
        "threshold": 50,
        "cut": 15,
        "audience": "all",
        "budget": 1000,
        "start_on": today - timedelta(days=1),
        "end_on": today + timedelta(days=10),
        "status": "redeem",
        "proposer": "测试",
    }
    p = Promo(**{**args, **kw})
    db.add(p)
    db.flush()
    return p


def _issue(db, p: Promo, r: Resident) -> Coupon:
    c = Coupon(promo_id=p.id, resident_id=r.id, issued_at=utcnow() - timedelta(hours=1))
    db.add(c)
    db.flush()
    return c


def test_first_visit_opens_account_then_same_person(client):
    me = _visit(client, 92001)
    assert me["level"] == "normal" and me["cards"] == [] and me["coupons"] == []
    # 再来一次还是同一个账户；搬了家按中台的房屋更新
    again = _visit(client, 92001, address="2栋1单元0302")
    assert again["account"] == me["account"]
    with SessionLocal() as db:
        r = _account(db, 92001)
        assert r.no == me["account"] and r.house == "2栋1单元0302"
        assert r.phone == "138****1234"
        assert r.verified_at and r.bound_at  # 身份以中台为准，开户即实名、绑房
        assert r.birth_year is None and r.channel_id is None
        assert r.last_active == cn_date(utcnow())


def test_order_gets_member_discount_and_cancel_refunds_paid(client, operator):
    me = _visit(client, 92002)
    with SessionLocal() as db:
        r = _account(db, 92002)
        market.buy(db, r, "gold", False, utcnow(), actor="测试")  # 运营代开金卡，9 折
        db.commit()
    items = client.get("/api/open/catalog", params={"community": COMMUNITY, "resident_id": 92002}, headers=HUB).json()[
        "items"
    ]
    svc = next(i for i in items if i["available"])
    assert svc["offer"]["off"] == round(svc["price"] * 0.1, 2) and "金卡" in svc["offer"]["note"]
    assert svc["offer"]["pay"] == round(svc["price"] - svc["offer"]["off"], 2)
    assert svc["offer"]["label"] == svc["offer"]["note"] == "金卡会员 9 折"
    # 不带居民编号就只给标价
    plain = client.get("/api/open/catalog", params={"community": COMMUNITY}, headers=HUB).json()["items"]
    assert all(i["offer"] is None for i in plain)

    at = (utcnow() + timedelta(days=1)).replace(microsecond=0).isoformat() + "Z"
    o = client.post(
        "/api/open/orders", headers=HUB, json={**_me(92002), "service": svc["service"], "appointment_at": at}
    )
    assert o.status_code == 201, o.text
    o = o.json()
    assert o["amount"] == svc["price"] and o["discount"] == svc["offer"]["off"] and o["pay"] == svc["offer"]["pay"]
    # 运营端派单页看得出是居民端真下的单，挂在这个居民账户上
    row = next(x for x in client.get("/api/service/orders", headers=operator).json() if x["no"] == o["no"])
    assert row["from_hub"] is True
    with SessionLocal() as db:
        assert _account(db, 92002).no == me["account"]
    # 只看得到自己的单
    mine = client.get("/api/open/orders", params={"resident_id": 92002}, headers=HUB).json()["items"]
    assert [x["no"] for x in mine] == [o["no"]]
    assert client.get(f"/api/open/orders/{o['no']}", params={"resident_id": 92001}, headers=HUB).status_code == 404


def test_claim_coupon_and_trial_card(client):
    _visit(client, 92003)
    _visit(client, 92004)
    with SessionLocal() as db:
        r = _account(db, 92003)
        cut = _issue(db, _promo(db), r)
        trial = _issue(db, _promo(db, kind="trial"), r)
        db.commit()
        cut_id, trial_id = cut.id, trial.id
    me = _visit(client, 92003)
    assert {c["id"]: c["status"] for c in me["coupons"]} == {cut_id: "issued", trial_id: "issued"}
    # 别人领不了
    r = client.post(f"/api/open/coupons/{cut_id}/claim", headers=HUB, json={"resident_id": 92004})
    assert r.status_code == 404
    me = client.post(f"/api/open/coupons/{cut_id}/claim", headers=HUB, json={"resident_id": 92003}).json()
    got = next(c for c in me["coupons"] if c["id"] == cut_id)
    assert got["status"] == "claimed" and got["rule"] == "全品类 满 ¥50 减 ¥15" and got["face"] == "¥15"
    r = client.post(f"/api/open/coupons/{cut_id}/claim", headers=HUB, json={"resident_id": 92003})
    assert r.status_code == 400 and "已领过" in r.json()["detail"]
    # 体验卡领了直接是金卡，券列表里不再出现
    me = client.post(f"/api/open/coupons/{trial_id}/claim", headers=HUB, json={"resident_id": 92003}).json()
    assert me["level"] == "gold" and me["cards"][0]["name"] == "金卡体验卡"
    assert [c["id"] for c in me["coupons"]] == [cut_id]
    with SessionLocal() as db:
        m = db.scalar(select(Membership).where(Membership.resident_id == _account(db, 92003).id))
        assert m.source == "trial"


def test_elder_needs_age_from_hub(client):
    _visit(client, 92005)
    _visit(client, 92006, birth_year=utcnow().year - 80)
    with SessionLocal() as db:
        with pytest.raises(FlowError, match="不知道这位居民的年龄"):
            market.apply_elder(db, _account(db, 92005), "测试", utcnow())
        m = market.apply_elder(db, _account(db, 92006), "测试", utcnow())
        assert m.level == "elder"
        db.rollback()


def test_real_residents_not_simulated(client):
    """模拟只动演示数据里的居民：真实居民不会被模拟领券、打开 App、推进各环节、答问卷"""
    _visit(client, 92007)
    with SessionLocal() as db:
        r = _account(db, 92007)
        today = cn_date(utcnow())
        days = [today + timedelta(days=i) for i in range(1, 21)]
        r.active = [*r.active, *(growth.dnum(d) for d in days)]  # 假设他之后天天打开（真打开会这样记）
        c = _issue(db, _promo(db, end_on=today + timedelta(days=30)), r)
        before = list(r.active)
        growth.simulate(db, days[0], days[4])
        for d in days:
            market.simulate_day(db, d)
            sat.simulate_day(db, d)
        assert c.status == "issued"
        assert r.active == before and r.first_use_at is None
        sat.push_nps(db, days[-1], random.Random(1))
        assert not db.scalar(select(Survey).where(Survey.resident_id == r.id))
        db.rollback()


def test_community_must_exist(client):
    r = client.post("/api/open/residents", headers=HUB, json={**_me(92008), "community": "没有的小区"})
    assert r.status_code == 404
    with SessionLocal() as db:
        assert _account(db, 92008) is None
