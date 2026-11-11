"""算力利用率 + 闲时出租：负载按真实对话量算、撮合规则（型号 / 底价 / 保底余量 / 窗口）、自动撮合与超时、
执行让路与补偿、验收（自动通过 / 补跑一次）、月底出应收、边缘盒子按 SN 汇总的出租收入。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import compute, pricing, rules
from app.db import SessionLocal
from app.fulfil import FlowError, current_period, period_range
from app.models import ComputeNode, ComputeRental, DailyStat, Settlement
from app.timeutil import cn_date, utcnow


def _node(db, code):
    return db.scalar(select(ComputeNode).where(ComputeNode.code == code))


def _order(db, now, gpu="A10 24G", cards=6, hours=6, nights=2, price=2.0, ahead=10, **kw):
    return compute.create(
        db,
        tenant=kw.get("tenant", "测试大学"),
        tenant_kind="高校",
        task="测试训练",
        kind="训练",
        gpu=gpu,
        cards=cards,
        hours=hours,
        nights=nights,
        price=price,
        start_date=cn_date(now) + timedelta(days=ahead),
        actor="测试",
        at=now,
    )


def _locked(db, now, code="GPU-B03", **kw):
    """挂单 → 撮合到 code → 锁定（B03 平时没有社区负载，挂出来专门测）"""
    n = _node(db, code)
    n.rentable = True
    r = _order(db, now, **kw)
    compute.match(db, r, n.id, "测试", now)
    compute.lock(db, r, "测试", now)
    return r, n


def _after_last_night(r):
    """最后一晚跑完后的第二天（按晚补到昨天）"""
    return compute.night_hours(compute._d(r.nights[-1]), 0, 1)[0] + timedelta(days=1, hours=1)


def test_load_comes_from_daily_turns_times_tokens():
    """边缘盒子的问答负载 = 本小区本地模型智能体当天轮数 × 每轮 Token ÷ 单卡能力，按居民小时分布摊（晚上 8 点比凌晨 3 点忙）"""
    with SessionLocal() as db:
        ctx = compute.Ctx(db)
        day = cn_date(utcnow()) - timedelta(days=2)
        n = _node(db, "EB-0001")
        prof = pricing.agent_profiles(db)
        tokens = sum(
            r.turns * (prof[r.agent_id]["in"] + prof[r.agent_id]["out"])
            for r in db.scalars(select(DailyStat).where(DailyStat.day == day, DailyStat.community_id == n.community_id))
            if prof[r.agent_id]["model"] == "qwen-4b"
        )
        hours = compute.base_load(ctx, day)[n.id]
        cards = sum(h.get("chat", 0) for h in hours)
        assert tokens > 0 and cards == pytest.approx(tokens / compute.capacity(n), rel=1e-6)
        assert hours[20]["chat"] > hours[3]["chat"] * 10
        # 云端模型的生成不占边缘盒子，只有检索重排 / 审核落在机房 B 区
        assert "guard" not in hours[20] and sum(compute.base_load(ctx, day)[_node(db, "GPU-B01").id][20].values()) > 0


def test_zone_fills_first_server_before_next():
    """机房同一区先把前面的机器压到 75%，后面的才分到负载"""
    with SessionLocal() as db:
        ctx = compute.Ctx(db)
        load = compute.base_load(ctx, cn_date(utcnow()) - timedelta(days=2))
        b1, b2 = _node(db, "GPU-B01"), _node(db, "GPU-B02")
        busy_hours = [h for h in range(24) if sum(load[b2.id][h].values()) > 1e-9]
        assert busy_hours
        for h in busy_hours:
            assert sum(load[b1.id][h].values()) == pytest.approx(b1.cards * rules.COMPUTE_FILL_CAP)


def test_create_rejects_bad_demand():
    with SessionLocal() as db:
        now = utcnow()
        with pytest.raises(FlowError, match="单台最多"):
            _order(db, now, cards=8)  # A10 单台 8 卡，留 1 卡保底，最多 7
        with pytest.raises(FlowError, match="最多 10 小时"):
            _order(db, now, hours=11)
        with pytest.raises(FlowError, match="最早明天"):
            _order(db, now, ahead=0)
        with pytest.raises(FlowError, match="没有这种显卡"):
            _order(db, now, gpu="H100")
        db.rollback()


def test_match_needs_same_gpu_floor_price_and_rentable():
    with SessionLocal() as db:
        now = utcnow()
        b3 = _node(db, "GPU-B03")
        b3.rentable = False
        r = _order(db, now, price=1.5)
        c = {x["code"]: x for x in compute.candidates(db, r, now)}
        assert set(c) == {"GPU-B01", "GPU-B02", "GPU-B03"}  # 只列同型号
        assert not c["GPU-B03"]["ok"] and "没挂闲时出租" in c["GPU-B03"]["why"]
        assert any("低于底价" in w for w in c["GPU-B02"]["why"])
        with pytest.raises(FlowError, match="低于底价"):
            compute.match(db, r, b3.id, "测试", now)
        db.rollback()


def test_match_keeps_community_reserve():
    """保底：给社区留 max(1, 预测负载 × 1.3 向上取整)；B01 夜里有社区负载，整晚 10 小时凑不出比最紧那小时更多的卡"""
    with SessionLocal() as db:
        now = utcnow()
        b1, b2 = _node(db, "GPU-B01"), _node(db, "GPU-B02")
        assert compute.reserve(b1, 1.6) == 3 and compute.reserve(b1, 0.1) == 1
        free = compute.rentable_by_hour(compute.Ctx(db), b1, cn_date(now))
        r = _order(db, now, cards=min(free.values()) + 1, hours=10)
        ctx = compute.Ctx(db)
        p = compute.plan(ctx, r, b1, now)
        assert not p["ok"] and any("凑不出" in w for w in p["why"])
        assert compute.plan(ctx, r, b2, now)["ok"]  # B02 夜里空，同一单能接
        db.rollback()


def test_auto_match_then_release_after_hold_then_cancel_at_deadline():
    with SessionLocal() as db:
        now = utcnow()
        _node(db, "GPU-B03").rentable = True
        r = _order(db, now, ahead=3)
        compute.tick(db, now + timedelta(minutes=rules.COMPUTE_AUTO_MATCH_MIN - 1))
        assert r.status == "list"
        compute.tick(db, now + timedelta(minutes=rules.COMPUTE_AUTO_MATCH_MIN))
        assert r.status == "match" and r.node.gpu == r.gpu
        hold = r.matched_at + timedelta(hours=rules.COMPUTE_MATCH_HOLD_HOURS)
        compute.tick(db, hold)
        assert r.status == "list" and r.node_id is None  # 24 小时没锁定，释放
        compute.tick(db, compute.first_start(r))
        assert r.status == "cancel" and "没锁定" in r.cancel_reason
        db.rollback()


def test_surge_preempts_rental_and_compensates():
    """社区负载突增：出租让路，让出的卡时不收费，另按原价 30% 补偿"""
    with SessionLocal() as db:
        now = utcnow()
        r, n = _locked(db, now, cards=6, hours=4, nights=2, price=2.0)
        start = compute.night_hours(compute._d(r.nights[0]), r.window_start, 1)[0]
        compute.add_surge(db, n, start, 2, 5.5, "测试突增", "测试", now)  # 2 小时社区占 6 卡 → 只剩 2 卡给出租
        compute.tick(db, compute.first_start(r))
        assert r.status == "run"
        compute.tick(db, _after_last_night(r))
        assert r.status == "accept"
        assert r.runs[0]["got"][:2] == [2, 2] and r.runs[1]["got"] == [6, 6, 6, 6]
        assert r.lost == 8 and r.card_hours == 40
        assert r.comp == pytest.approx(8 * 2.0 * rules.COMPUTE_PREEMPT_COMP)
        assert r.amount == pytest.approx(40 * 2.0 - r.comp)
        db.rollback()


def test_cancel_rules():
    with SessionLocal() as db:
        now = utcnow()
        r, _ = _locked(db, now)
        with pytest.raises(FlowError, match="取消原因"):
            compute.cancel(db, r, " ", "测试", now)
        with pytest.raises(FlowError, match="已经开始执行"):
            compute.cancel(db, r, "不要了", "测试", compute.first_start(r))
        compute.cancel(db, r, "不要了", "测试", now)
        assert r.status == "cancel"
        # 取消后卡释放：同一时段能再撮合
        r2 = _order(db, now)
        assert compute.plan(compute.Ctx(db), r2, r.node, now)["ok"]
        db.rollback()


def test_booked_cards_block_second_order():
    """已撮合 / 锁定的卡不能重复卖"""
    with SessionLocal() as db:
        now = utcnow()
        r, n = _locked(db, now, cards=6, hours=10)
        r2 = _order(db, now, cards=2, hours=10)
        with pytest.raises(FlowError, match="凑不出"):
            compute.match(db, r2, n.id, "测试", now)
        db.rollback()


def test_auto_accept_after_72h_and_rework_only_once():
    with SessionLocal() as db:
        now = utcnow()
        r, _ = _locked(db, now, nights=1)
        compute.tick(db, _after_last_night(r))
        assert r.status == "accept"
        at = _after_last_night(r)
        with pytest.raises(FlowError, match="哪里不满意"):
            compute.accept(db, r, False, "", "需求方", at)
        compute.accept(db, r, False, "结果不全", "需求方", at)
        assert r.status == "run" and len(r.nights) == 2 and r.rework_nights == [r.nights[-1]]
        compute.tick(db, _after_last_night(r))
        assert r.status == "accept" and r.card_hours == 36  # 补跑的不计费
        with pytest.raises(FlowError, match="补跑过"):
            compute.accept(db, r, False, "还是不行", "需求方", _after_last_night(r))
        compute.tick(db, r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS) - timedelta(minutes=1))
        assert r.status == "accept"
        compute.tick(db, r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS))
        assert r.status == "billing" and r.accepted_at == r.finished_at + timedelta(hours=rules.COMPUTE_ACCEPT_HOURS)
        db.rollback()


def test_month_end_bill_and_income_by_device():
    """验收通过的按需求方月底合成一张应收结算单；边缘盒子的收入按 SN 归到验收那个月"""
    with SessionLocal() as db:
        now = utcnow()
        r1, _ = _locked(db, now, nights=1, tenant="月底出账测试方")
        r2, edge = _locked(db, now, code="EB-0003", gpu="RTX 4090 24G", cards=2, hours=4, nights=1, price=1.6, ahead=12)
        r2.tenant = "月底出账测试方"
        t = max(_after_last_night(r1), _after_last_night(r2))
        compute.tick(db, t)
        for r in (r1, r2):
            compute.accept(db, r, True, "", "需求方", t)
        period = current_period(r2.accepted_at)
        before = compute.rental_income_by_device(db, period)
        assert r2.amount == pytest.approx(2 * 4 * 1.6) and before.get(edge.device_sn, 0) >= r2.amount
        assert "GPU-B03" not in before  # 机房 GPU 平台自有，不在里面
        _, end = period_range(period)
        compute.tick(db, end)
        assert r1.status == "billing"  # 账期结束 1 小时后才出
        compute.tick(db, end + timedelta(hours=1))
        assert r1.status == r2.status == "settled" and r1.settlement_id == r2.settlement_id
        s = db.get(Settlement, r1.settlement_id)
        assert s.direction == "in" and s.period == period and s.system_amount == pytest.approx(r1.amount + r2.amount)
        assert compute.rental_income_by_device(db, period) == before  # 出账后照样算
        db.rollback()


def test_rentable_toggle_blocked_while_busy():
    with SessionLocal() as db:
        now = utcnow()
        r, n = _locked(db, now)
        with pytest.raises(FlowError, match="跑完才能撤下"):
            compute.set_rentable(db, n, False, "", "测试", now)
        db.rollback()


def test_seed_receivables_come_from_rentals(client, admin, tester):
    """上个月闲时出租的应收由出租单月底出账生成，不再有演示导入那行"""
    with SessionLocal() as db:
        ss = list(db.scalars(select(Settlement).where(Settlement.source.like("闲时出租%"))))
        assert ss and all("导入" not in s.source for s in ss)
        for s in ss:
            rs = db.scalars(select(ComputeRental).where(ComputeRental.settlement_id == s.id)).all()
            assert rs and s.system_amount == pytest.approx(sum(r.amount for r in rs))
    assert client.get("/api/compute/rentals", headers=tester).status_code == 403
    assert client.get("/api/compute/usage", headers=admin).status_code == 200
    assert client.get("/api/dashboard/compute", headers=admin).json()["last_income"] > 0
