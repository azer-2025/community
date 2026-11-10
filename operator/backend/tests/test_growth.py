"""推广渠道与用户增长：渠道码、防刷、拉新奖励口径、奖励进分润单。"""

import random
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import growth, money, rules
from app.db import SessionLocal
from app.fulfil import FlowError
from app.models import ChannelCode, Community, ProfitBill, Provider, Resident
from app.seed_biz import money_last_period
from app.timeutil import utcnow


def _comm(db, name="澍园小区"):
    return db.scalar(select(Community).where(Community.name == name))


def test_paused_code_cannot_register_and_fraud_marks_suspect():
    with SessionLocal() as db:
        now = utcnow()
        c = _comm(db)
        code = growth.create_code(db, "grid", c.id, "测试网格员", 0, "", "测试", now)
        rnd = random.Random(1)
        # 同一台设备一天注册超过 3 个，这几个都标可疑，不算有效注册
        rs = [growth.register(db, c.id, code, now + timedelta(minutes=i), rnd, device="DTEST0001") for i in range(4)]
        for r in rs:
            growth.verify(r, r.registered_at + timedelta(hours=1))
        assert all(r.suspect for r in rs)
        assert not any(growth.valid_signup(r) for r in rs)
        growth.pause(db, code, "核查", "测试", now)
        with pytest.raises(FlowError, match="停用"):
            growth.register(db, c.id, code, now, rnd)
        # 别的小区的码不能用
        other = _comm(db, "江景苑")
        growth.resume(db, code, "测试", now)
        with pytest.raises(FlowError, match="不是这个小区"):
            growth.register(db, other.id, code, now, rnd)
        db.rollback()


def test_reward_rule_needs_verify_in_7_days_and_first_order_in_30():
    with SessionLocal() as db:
        now = utcnow()
        c = _comm(db)
        code = db.scalar(select(ChannelCode).where(ChannelCode.community_id == c.id, ChannelCode.kind == "poster"))
        rnd = random.Random(2)
        t0 = now - timedelta(days=40)
        ok = growth.register(db, c.id, code, t0, rnd)
        growth.verify(ok, t0 + timedelta(days=2))
        growth.bind(ok, t0 + timedelta(days=2, hours=1))
        growth.on_order_closed(db, ok.id, 999999, t0 + timedelta(days=20))
        assert growth.rewarded(ok)
        late_verify = growth.register(db, c.id, code, t0, rnd)
        growth.verify(late_verify, t0 + timedelta(days=9))
        growth.on_order_closed(db, late_verify.id, 999998, t0 + timedelta(days=10))
        assert not growth.rewarded(late_verify)  # 超过 7 天才实名
        late_order = growth.register(db, c.id, code, t0, rnd)
        growth.verify(late_order, t0 + timedelta(days=1))
        growth.on_order_closed(db, late_order.id, 999997, t0 + timedelta(days=35))
        assert not growth.rewarded(late_order)  # 超过 30 天才首单
        with pytest.raises(FlowError, match="先实名"):
            growth.bind(growth.register(db, c.id, code, t0, rnd), now)
        db.rollback()


def test_merchant_code_needs_provider_covering_community():
    with SessionLocal() as db:
        now = utcnow()
        p = db.scalar(select(Provider).where(Provider.short == "鲜邻生鲜"))  # 只覆盖澍园、江景苑
        with pytest.raises(FlowError, match="没有在"):
            growth.create_code(db, "merchant", _comm(db, "汉阳老街社区").id, "店长", 0, "", "测试", now, p.id)
        code = growth.create_code(db, "merchant", _comm(db).id, "店长", 0, "", "测试", now, p.id)
        assert code.payee_kind == "provider" and code.payee == p.name
        db.rollback()


def test_rewards_go_into_profit_bills():
    """上月拉新奖励：物业的进物业分润单，网格站 / 服务商的出推广渠道分润单，金额 = 人数 × ¥8"""
    with SessionLocal() as db:
        period = money_last_period(utcnow())
        got = growth.rewards(db, period)
        assert got, "演示数据里上月应该有拉新奖励"
        bills = list(db.scalars(select(ProfitBill).where(ProfitBill.period == period)))
        for (kind, payee), rs in got.items():
            b = next(
                b for b in bills if b.party == payee and b.kind == ("property" if kind == "property" else "channel")
            )
            lines = [ln for ln in b.lines if ln.kind == "reward"]
            if b.status in ("calc", "dispute"):
                assert sum(ln.amount for ln in lines) == len(rs) * rules.CHANNEL_REWARD
        # 平台自有渠道（公众号文章、活动）不发
        assert not any(k[0] == "platform" for k in got)
        assert not any(b.kind == "channel" and b.party == "网格员地推" for b in bills)  # 不再是导入的假数据
        db.rollback()


def test_recalc_channel_bill(client, admin):
    with SessionLocal() as db:
        period = money_last_period(utcnow())
        b = db.scalar(select(ProfitBill).where(ProfitBill.period == period, ProfitBill.kind == "channel"))
        assert b
        before = b.amount
        money.recalc_bill(db, b, "", "测试", utcnow())
        assert b.amount == before
        db.rollback()


def test_channel_api(client, operator, tester):
    rows = client.get("/api/growth/channels", headers=operator).json()["rows"]
    assert rows and "stats" in rows[0]
    c = _first_active(client, operator)
    r = client.post(
        "/api/growth/channels",
        json={"kind": "poster", "community_id": c, "owner": "测试物业", "cost": 100},
        headers=operator,
    )
    assert r.status_code == 200
    cid = r.json()["id"]
    assert client.post(f"/api/growth/channels/{cid}/pause", json={"reason": ""}, headers=operator).status_code == 400
    assert (
        client.post(f"/api/growth/channels/{cid}/pause", json={"reason": "换物料"}, headers=operator).status_code == 200
    )
    detail = client.get(f"/api/growth/channels/{cid}", headers=operator).json()
    assert detail["status"] == "paused" and len(detail["daily"]) == 14
    assert client.get("/api/growth/channels", headers=tester).status_code == 403
    ov = client.get("/api/growth/overview", headers=operator).json()
    f = [x["count"] for x in ov["funnel_all"]]
    assert f == sorted(f, reverse=True)  # 漏斗逐级变少


def _first_active(client, h):
    return client.get("/api/growth/options", headers=h).json()["communities"][0]["id"]


def test_resident_table_has_demo_data():
    with SessionLocal() as db:
        n = len(db.scalars(select(Resident.id)).all())
        assert n > 1000
