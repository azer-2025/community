"""产品与套餐定价、套餐额度、Token 定价：调价流程、按时间取价、额度阈值、加量升级降级、月底出账。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import fulfil, pricing
from app.db import SessionLocal
from app.fulfil import FlowError, current_period
from app.models import Account, Community, PriceChange, QuotaPeriod, Settlement
from app.timeutil import cn_date, utcnow


def _acc(db, name):
    return db.scalar(select(Account).where(Account.name == name))


def test_service_price_change_flow_and_orders_use_price_at_order_time():
    with SessionLocal() as db:
        now = utcnow()
        it = pricing.item(db, "service", "马桶疏通")
        old = pricing.values_at(it, now)["price"]
        with pytest.raises(FlowError, match="公示 7 天"):
            pricing.propose(db, it, "price", old + 10, "成本上涨", cn_date(now) + timedelta(days=2), "测试", now)
        c = pricing.propose(db, it, "price", old + 10, "成本上涨", cn_date(now) + timedelta(days=7), "测试", now)
        with pytest.raises(FlowError, match="已经有一张"):
            pricing.propose(db, it, "price", old + 5, "x", cn_date(now) + timedelta(days=9), "测试", now)
        imp = pricing.measure(db, c, "测试", now)
        assert imp["orders"] > 0 and imp["resident_delta"] == 10 * imp["orders"]
        pricing.submit(db, c, "测试", now)
        with pytest.raises(FlowError, match="管理员"):
            pricing.decide(db, c, True, "", "运营", "operator", now)
        # 审批晚了 3 天：公示期从审批算，生效日往后推
        later = now + timedelta(days=3)
        pricing.decide(db, c, True, "", "主管", "admin", later)
        assert cn_date(c.effective_at) == cn_date(later) + timedelta(days=7)
        pricing.tick(db, c.effective_at - timedelta(minutes=1))
        assert c.status == "notice"
        pricing.tick(db, c.effective_at)
        assert c.status == "live"
        # 生效前下的单按旧价，之后的按新价
        comm = db.scalar(select(Community).where(Community.name == "澍园小区"))
        o1 = fulfil.create_order(db, comm.id, "马桶疏通", "甲", "1 栋", "auto", c.effective_at - timedelta(hours=1))
        o2 = fulfil.create_order(db, comm.id, "马桶疏通", "乙", "1 栋", "auto", c.effective_at + timedelta(hours=1))
        assert (o1.amount, o2.amount) == (old, old + 10)
        db.rollback()


def test_model_price_rules_cost_floor_and_plan_on_month_start():
    with SessionLocal() as db:
        now = utcnow()
        m = pricing.item(db, "model", "qwen-plus")
        with pytest.raises(FlowError, match="成本价"):
            pricing.propose(db, m, "in", 0.5, "冲量", cn_date(now) + timedelta(days=30), "测试", now)
        with pytest.raises(FlowError, match="只收输入价"):
            pricing.propose(
                db, pricing.item(db, "model", "bge-m3"), "out", 1, "x", cn_date(now) + timedelta(days=30), "测试", now
            )
        p = pricing.item(db, "plan", "pro")
        first = pricing.earliest("plan", True, now)
        assert first.day == 1
        with pytest.raises(FlowError, match="1 日"):
            pricing.propose(db, p, "fee", 2980, "x", first + timedelta(days=1), "测试", now)
        # 减额度对客户不利，按涨价的公示期
        assert pricing.worse("quota", 5000, 4000) and not pricing.worse("quota", 5000, 6000)
        db.rollback()


def test_quota_thresholds_logged_at_the_time_and_month_bill():
    with SessionLocal() as db:
        now = utcnow()
        # 上个月：梧桐里体验版 10 多号用完降级，买了加量包恢复；澍园基础版用完按量，后来升级
        last = [q for q in db.scalars(select(QuotaPeriod)) if q.period < current_period(now)]
        wt = next(q for q in last if q.account.name == "梧桐里物业服务中心" and q.period == max(x.period for x in last))
        assert wt.was_out and wt.billed_at and wt.amount == 30  # 只有加量包的钱，降级不另收费
        sy = next(q for q in last if q.account.name == "澍园物业服务有限公司" and q.period == wt.period)
        kinds = {x["kind"] for x in sy.bill}
        assert {"fee", "upgrade", "overage"} <= kinds
        s = db.get(Settlement, sy.settlement_id)
        assert s.direction == "in" and abs(s.system_amount - sy.amount) < 0.01
        # 超额部分按当天的 Token 价算：价格改了，账单金额跟着变
        m0 = pricing.meter(db, sy, s.created_at)
        assert m0["over_amount"] > 0
        db.rollback()


def test_pack_upgrade_and_downgrade_rules():
    with SessionLocal() as db:
        now = utcnow()
        lj = _acc(db, "汉阳老街社区物业站")
        qp = pricing.current(db, lj, now)
        assert qp.state == "degrade"
        with pytest.raises(FlowError, match="几档"):
            pricing.buy_pack(db, lj, 123, "测试", now)
        pricing.buy_pack(db, lj, 1000, "测试", now)
        assert qp.state in ("normal", "warn") and qp.packs[-1]["amount"] == 30
        # 升级立即生效，按剩余天数补差
        assert pricing.change_plan(db, lj, "basic", "测试", now) == "now"
        assert pricing.plan_at(qp, now)[0] == "basic" and qp.upgrades[-1]["amount"] > 0
        # 降级要等下个月
        jx = _acc(db, "锦绣花园物业管理处")
        assert jx.next_plan == "basic"
        assert pricing.change_plan(db, jx, "pro", "测试", now) == "cancel" and jx.next_plan is None
        assert pricing.change_plan(db, jx, "trial", "测试", now) == "later" and jx.plan == "pro"
        dev = db.scalar(select(Account).where(Account.kind == "developer"))
        with pytest.raises(FlowError, match="按量"):
            pricing.buy_pack(db, dev, 500, "测试", now)
        db.rollback()


def test_quota_change_measured_on_last_month_usage():
    with SessionLocal() as db:
        c = db.scalar(select(PriceChange).where(PriceChange.field == "quota"))
        assert c.impact["exceed_before"] >= 1 and c.impact["usage"]
        rule = db.scalar(select(PriceChange).where(PriceChange.status == "live"))
        assert rule and rule.item.kind == "model"


def test_pricing_api_and_permissions(client, operator, admin, tester):
    r = client.get("/api/pricing/items?kind=service", headers=operator).json()
    assert r["rows"] and r["changes"]
    assert client.get("/api/pricing/items?kind=model", headers=tester).status_code == 403
    pending = next(c for c in r["changes"] if c["status"] == "approve")
    r = client.post(f"/api/pricing/changes/{pending['id']}/decide", json={"ok": True}, headers=operator)
    assert r.status_code == 400 and "管理员" in r.json()["detail"]
    accs = client.get("/api/pricing/accounts", headers=operator).json()
    assert any(a["current"] and a["current"]["state"] == "degrade" for a in accs)
    s = client.get("/api/finance/summary", headers=admin).json()
    assert s["pricing"]["changes"]["products_approve"] >= 1 and s["pricing"]["quota"]["out"]
    assert s["pricing"]["quota"]["last_plan"] > 0 and s["eco"]["review"] >= 1
