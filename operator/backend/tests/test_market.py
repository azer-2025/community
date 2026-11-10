"""会员、营销券、社区活动的流程规则。"""

import random
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import fulfil, growth, market, rules
from app.db import SessionLocal
from app.fulfil import FlowError
from app.models import ChannelCode, Community, Coupon, Membership, Provider, Resident
from app.timeutil import cn_date, cn_day_start, utcnow


def _comm(db, name="澍园小区"):
    return db.scalar(select(Community).where(Community.name == name))


def _resident(db, at, old=False):
    """一个已实名、已绑房的新居民（注册在 at 之前一天）"""
    c = _comm(db)
    code = db.scalar(select(ChannelCode).where(ChannelCode.community_id == c.id, ChannelCode.kind == "poster"))
    r = growth.register(db, c.id, code, at - timedelta(days=1), random.Random(7))
    r.birth_year = at.year - (80 if old else 40)
    growth.verify(r, at - timedelta(hours=20))
    growth.bind(r, at - timedelta(hours=19))
    return r


def test_member_buy_upgrade_renew():
    with SessionLocal() as db:
        now = utcnow()
        r = _resident(db, now)
        r.verified_at = None
        with pytest.raises(FlowError, match="先实名"):
            market.buy(db, r, "silver", False, now)
        growth.verify(r, now - timedelta(hours=1))
        s = market.buy(db, r, "silver", True, now)
        assert market.level_of(db, r.id, cn_date(now)) == "silver"
        # 同等级再买 = 续期，接在后面
        s2 = market.buy(db, r, "silver", True, now)
        assert s2.start_on == s.end_on + timedelta(days=1)
        # 银卡升金卡：今天起金卡，银卡剩余价值抵扣
        g = market.buy(db, r, "gold", False, now + timedelta(days=10))
        assert g.source == "upgrade" and g.price < rules.MEMBER_LEVELS["gold"]["price"]
        assert market.level_of(db, r.id, cn_date(now + timedelta(days=10))) == "gold"
        with pytest.raises(FlowError, match="不能买"):
            market.buy(db, r, "silver", False, now + timedelta(days=11))
        db.rollback()


def test_auto_renew_grace_then_expire(monkeypatch):
    with SessionLocal() as db:
        now = utcnow()
        r = _resident(db, now - timedelta(days=40))
        m = market.buy(db, r, "silver", True, now - timedelta(days=40))
        end = m.end_on
        monkeypatch.setattr(rules, "RENEW_SUCCESS", 0)  # 扣款一直失败
        market.renew_day(db, end + timedelta(days=1))
        assert m.renew_fails == 1 and not m.ended
        market.renew_day(db, end + timedelta(days=1))  # 同一天再跑不重复扣
        assert m.renew_fails == 1
        market.renew_day(db, end + timedelta(days=rules.RENEW_GRACE_DAYS + 1))
        assert m.ended == "expired"
        # 另一位：扣款成功，接着续一段
        r2 = _resident(db, now - timedelta(days=40))
        m2 = market.buy(db, r2, "silver", True, now - timedelta(days=40))
        monkeypatch.setattr(rules, "RENEW_SUCCESS", 1)
        market.renew_day(db, m2.end_on + timedelta(days=1))
        assert m2.ended == "renewed"
        nxt = db.scalar(select(Membership).where(Membership.resident_id == r2.id, Membership.source == "renew"))
        assert nxt and nxt.start_on == m2.end_on + timedelta(days=1)
        db.rollback()


def test_elder_and_discount_not_stacked():
    with SessionLocal() as db:
        now = utcnow()
        young = _resident(db, now)
        with pytest.raises(FlowError, match="75 岁"):
            market.apply_elder(db, young, "测试", now)
        old = _resident(db, now, old=True)
        market.apply_elder(db, old, "测试", now)
        # 银发关怀只管居家养老、健康医疗
        assert market.member_discount(db, old.id, "家政保洁", 100, cn_date(now))[0] == 0
        off, _, by = market.member_discount(db, old.id, "居家养老", 100, cn_date(now))
        assert off == 20 and by == "elder"
        o = fulfil.create_order(db, old.community_id, "助浴上门", old.name, old.house, "auto", now, resident_id=old.id)
        assert o.discount_by == "elder" and o.discount == round(o.amount * 0.2, 2)
        db.rollback()


def _promo(db, now, **kw):
    args = {
        "name": "测试券",
        "kind": "cut",
        "threshold": 50,
        "cut": 15,
        "audience_key": "all",
        "community_id": _comm(db).id,
        "budget": 30,
        "start_on": cn_date(now) + timedelta(days=1),
        "end_on": cn_date(now) + timedelta(days=10),
        "actor": "测试",
        "at": now,
    }
    return market.create_promo(db, **{**args, **kw})


def test_promo_flow_budget_stop_and_cancel_returns_coupon():
    with SessionLocal() as db:
        now = utcnow()
        with pytest.raises(FlowError, match="最早是明天"):
            _promo(db, now, start_on=cn_date(now))
        p = _promo(db, now)
        assert p.estimate["audience"] > 0
        market.submit_promo(db, p, "测试", now)
        with pytest.raises(FlowError, match="管理员"):
            market.decide_promo(db, p, True, "", "测试", "operator", now)
        market.decide_promo(db, p, True, "", "测试", "admin", now)
        start = cn_day_start(p.start_on) + timedelta(hours=10)
        market.transitions(db, start)  # 开始日推送
        assert p.status == "redeem"
        # 挑没有会员折扣的居民（会员折扣和券不叠加，会员可能用不上券）
        cs = [
            c
            for c in db.scalars(select(Coupon).where(Coupon.promo_id == p.id))
            if not market.segments(db, c.resident_id, p.start_on)
        ]
        assert len(cs) >= 3
        # 两个居民领券、下单：预算 ¥30，用掉两张 ¥15 就停
        used = []
        for c in cs[:3]:
            market.claim(db, c, start + timedelta(minutes=5))
        orders = []
        for c in cs[:2]:
            r = db.get(Resident, c.resident_id)
            o = fulfil.create_order(
                db,
                r.community_id,
                "日常保洁 3 小时",
                r.name,
                r.house,
                "auto",
                start + timedelta(hours=1),
                resident_id=r.id,
            )
            orders.append(o)
            used.append(c)
        assert all(o.discount_by == "coupon" and o.discount == 15 for o in orders)
        assert p.status == "review" and p.stop_reason == "预算用完提前结束"
        assert cs[2].status == "void"  # 没用的作废
        # 取消订单：活动已停，券作废不退
        fulfil.cancel(db, orders[0], "不需要了", "测试", start + timedelta(hours=2))
        assert used[0].status == "void"
        db.rollback()


def test_member_discount_vs_coupon_takes_bigger():
    with SessionLocal() as db:
        now = utcnow()
        r = _resident(db, now)
        market.buy(db, r, "gold", False, now)  # 9 折
        p = _promo(db, now, budget=1000, audience_key="members")
        market.submit_promo(db, p, "测试", now)
        market.decide_promo(db, p, True, "", "测试", "admin", now)
        start = cn_day_start(p.start_on) + timedelta(hours=10)
        market.transitions(db, start)
        c = db.scalar(select(Coupon).where(Coupon.promo_id == p.id, Coupon.resident_id == r.id))
        market.claim(db, c, start)
        # 150 元保洁：金卡省 15，满 50 减 15 也是 15 → 不叠加，取一个；380 深度保洁：金卡省 38 > 券 15
        b = market.best_offer(db, r, "家政保洁", 380, start)
        assert b["by"] == "member" and b["off"] == 38
        b = market.best_offer(db, r, "家政保洁", 60, start)
        assert b["by"] == "coupon" and b["off"] == 15
        db.rollback()


def test_event_flow_waitlist_and_checklist():
    with SessionLocal() as db:
        now = utcnow()
        c = _comm(db)
        p = db.scalar(select(Provider).where(Provider.short == "鲜邻生鲜"))
        begin = now + timedelta(days=5)
        e = market.create_event(
            db,
            name="测试活动",
            community_id=c.id,
            place="广场",
            start_at=begin,
            end_at=begin + timedelta(hours=2),
            capacity=5,
            budget=100,
            partners=[p.id],
            note="",
            actor="测试",
            at=now,
        )
        far = db.scalar(select(Provider).where(Provider.short == "小橙子托育"))  # 不在澍园
        with pytest.raises(FlowError, match="不能做合作方"):
            market.create_event(
                db,
                name="x",
                community_id=c.id,
                place="x",
                start_at=begin,
                end_at=begin + timedelta(hours=1),
                capacity=5,
                budget=0,
                partners=[far.id],
                note="",
                actor="测试",
                at=now,
            )
        market.submit_event(db, e, "测试", now)
        market.decide_event(db, e, True, "", "测试", "admin", now)
        assert e.status == "warm" and e.channel
        with pytest.raises(FlowError, match="必做项"):
            market.open_signup(db, e, "测试", now)
        for k, v in rules.EVENT_CHECKLIST.items():
            if v["required"]:
                market.check_item(db, e, k, True, "测试", now)
        market.open_signup(db, e, "测试", now)
        rs = [_resident(db, now) for _ in range(6)]
        ss = [market.signup(db, e, r, now + timedelta(minutes=i)) for i, r in enumerate(rs)]
        assert [s.status for s in ss].count("waitlist") == 1
        nxt = market.cancel_signup(db, ss[0], now + timedelta(hours=1))
        assert nxt is ss[5] and ss[5].status == "signed"  # 候补递补
        with pytest.raises(FlowError, match="截止"):
            market.signup(db, e, _resident(db, now), begin - timedelta(hours=1))
        market.transitions(db, begin + timedelta(minutes=1))
        assert e.status == "live"
        market.transitions(db, begin + timedelta(hours=3))
        assert e.status == "review" and e.channel.status == "paused"
        market.finish_event(db, e, 90, "顺利", "测试", begin + timedelta(days=1))
        assert e.status == "done"
        db.rollback()


def test_market_api(client, operator, admin):
    assert client.get("/api/market/members", headers=operator).status_code == 200
    rows = client.get("/api/market/promos", headers=operator).json()
    assert {p["status"] for p in rows} >= {"done", "redeem", "rejected", "approve", "plan"}
    pending = next(p for p in rows if p["status"] == "approve")
    r = client.post(f"/api/market/promos/{pending['id']}/decide", json={"ok": True}, headers=operator)
    assert r.status_code == 400 and "管理员" in r.json()["detail"]
    est = client.post(
        "/api/market/promos/estimate",
        json={
            "name": "x",
            "kind": "discount",
            "rate": 0.8,
            "max_off": 20,
            "audience": "dormant",
            "budget": 500,
            "start_on": "2099-01-01",
            "end_on": "2099-01-10",
        },
        headers=operator,
    ).json()
    assert est["audience"] > 0 and "basis" in est
    evs = client.get("/api/market/events", headers=operator).json()
    assert {e["status"] for e in evs} >= {"done", "review", "signup", "warm", "approve", "cancelled"}
