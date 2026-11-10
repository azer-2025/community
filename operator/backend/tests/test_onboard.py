"""服务商入驻、资质核验、接入配置的流程规则。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import fulfil, onboard, qualify
from app.db import SessionLocal
from app.models import Community, Credential, Provider
from app.timeutil import cn_date, utcnow


def _comm(db, name):
    return db.scalar(select(Community).where(Community.name == name))


def _prov(db, name):
    return db.scalar(select(Provider).where(Provider.short == name))


def _cert(p, kind, holder=""):
    return next(c for c in p.credentials if c.kind == kind and c.holder == holder)


def test_full_onboarding_path_trial_then_live():
    with SessionLocal() as db:
        now = utcnow()
        a, b = _comm(db, "澍园小区"), _comm(db, "梧桐里")
        # 没有入驻的开锁服务商，居民端下不了单
        with pytest.raises(fulfil.FlowError, match="还没有入驻"):
            fulfil.create_order(db, a.id, "开锁上门", "测试", "", "auto", now)
        p = onboard.apply(
            db,
            name="测试开锁服务部",
            short="测试开锁",
            category="开锁换锁",
            communities=[a.id, b.id],
            legal="张三",
            phone="13800000000",
            credit_code="91420105MA4K3000X1",
            staff=3,
            channel="运营代录",
            actor="测试",
            at=now,
        )
        with pytest.raises(fulfil.FlowError, match="材料没传齐"):
            onboard.advance(db, p, "", "测试", now)
        onboard.simulate_materials(db, p, now)
        for _ in range(3):  # 受理 → 初审 → 资质
            onboard.advance(db, p, "", "测试", now)
        assert p.stage == "sign"
        with pytest.raises(fulfil.FlowError, match="分成比例"):
            onboard.sign(db, p, 0.99, 3, "manual", "测试", now)
        onboard.sign(db, p, 0.8, 3, "manual", "测试", now)
        onboard.start_sandbox(db, p, "测试", now)
        onboard.run_cases(db, p, 2, now)
        assert p.access_status == "sandbox"  # 4 个用例没跑完，不能验收
        onboard.run_cases(db, p, 4, now)
        with pytest.raises(fulfil.FlowError, match="试运营小区"):
            onboard.accept_access(db, p, True, _comm(db, "江景苑").id, "", "测试", now)
        onboard.accept_access(db, p, True, a.id, "", "测试", now)
        assert p.stage == "trial"
        # 试运营只在指定小区接单，权重减半
        with pytest.raises(fulfil.FlowError, match="还没有入驻"):
            fulfil.create_order(db, b.id, "开锁上门", "测试", "", "auto", now)
        assert qualify.weight(p) == pytest.approx(0.5)
        with pytest.raises(fulfil.FlowError, match="试运营还没达标"):
            onboard.go_live(db, p, "测试", now)
        t = now
        for _ in range(5):
            o = fulfil.create_order(db, a.id, "开锁上门", "测试", "", "auto", t, 60)
            assert o.provider_id == p.id
            fulfil.accept(db, o, t + timedelta(minutes=2))
            fulfil.arrive(db, o, o.appointment_at)
            fulfil.finish(db, o, o.arrived_at + timedelta(minutes=20))
            fulfil.check(db, o, True, "", o.finished_at + timedelta(minutes=5))
            fulfil.rate(db, o, 5, "", o.closed_at or o.finished_at + timedelta(minutes=6))
            t += timedelta(hours=3)
        with pytest.raises(fulfil.FlowError, match="满 14 天"):
            onboard.go_live(db, p, "测试", t)
        onboard.go_live(db, p, "测试", now + timedelta(days=15))
        assert p.stage == "live" and qualify.coverage(p) == [a.id, b.id]
        # 分成比例：签约当月生效
        assert qualify.rate_for(p, fulfil.current_period(now)) == pytest.approx(0.8)
        db.rollback()


def test_expired_license_blocks_dispatch_and_renew_restores():
    with SessionLocal() as db:
        now = utcnow()
        p = _prov(db, "邻里快送")
        assert "营业执照已过期" in qualify.dispatch_block(p, now)
        o = fulfil.create_order(db, _comm(db, "梧桐里").id, "代买药品", "测试", "", "auto", now)
        assert o.need_manual and o.provider_id is None
        c = next(x for x in fulfil.candidates(db, o, now) if x["id"] == p.id)
        assert "营业执照已过期" in c["block"]
        # 换新证核验通过 → 自动恢复
        onboard.renew(db, _cert(p, "营业执照"), "NEW001", cn_date(now) + timedelta(days=3650), now)
        assert qualify.dispatch_block(p, now) == ""
        fulfil.assign(db, o, p.id, "测试", now)
        assert o.status == "dispatched"
        db.rollback()


def test_expired_staff_cert_reduces_capacity_and_review_rules():
    with SessionLocal() as db:
        now = utcnow()
        p = _prov(db, "安家家政")
        assert qualify.off_duty(p, cn_date(now)) == ["罗小梅"]
        assert qualify.capacity(p, now) == p.capacity - 1
        c = _cert(p, "健康证", "罗小梅")
        with pytest.raises(fulfil.FlowError, match="已过期"):
            onboard.review(db, c, True, "", "测试", now)  # 过期的人工也不能判通过
        onboard.renew(db, c, "NEW002", cn_date(now) + timedelta(days=365), now)
        assert qualify.capacity(p, now) == p.capacity
        # 待人工复核：不通过要写原因
        m = _cert(_prov(db, "晴川颐养"), "养老护理员证", "陈秀兰")
        assert m.result == "manual"
        with pytest.raises(fulfil.FlowError, match="原因"):
            onboard.review(db, m, False, "", "测试", now)
        onboard.review(db, m, True, "核对原件无误", "测试", now)
        assert m.result == "pass"
        db.rollback()


def test_rate_change_takes_effect_next_period():
    with SessionLocal() as db:
        now = utcnow()
        p = _prov(db, "安家家政")
        cur, nxt = fulfil.current_period(now), onboard.next_period(now)
        onboard.update_config(db, p, p.communities, p.capacity, 0.8, "测试", now)
        assert qualify.rate_for(p, cur) == pytest.approx(0.85)
        assert qualify.rate_for(p, nxt) == pytest.approx(0.8)
        db.rollback()


def test_rejected_needs_resubmit_and_reminders_only_once():
    with SessionLocal() as db:
        now = utcnow()
        p = _prov(db, "楚韵康复")
        assert p.rejected and p.stage == "qual"
        with pytest.raises(fulfil.FlowError, match="驳回"):
            onboard.advance(db, p, "", "测试", now)
        onboard.resubmit(db, p, now)  # 过期的执业许可证换了新证
        onboard.advance(db, p, "", "测试", now)
        assert p.stage == "sign"
        assert onboard.tick(db, now) == 0  # 演示数据里该提醒的都提醒过了，不重复
        db.rollback()


def test_onboard_api_permissions_and_shapes(client, operator, tester):
    rows = client.get("/api/onboard/providers", headers=operator).json()
    trial = next(r for r in rows if r["stage"] == "trial")
    d = client.get(f"/api/onboard/providers/{trial['id']}", headers=operator).json()
    assert d["trial"]["checks"] and d["rates"]
    creds = client.get("/api/onboard/credentials", headers=operator).json()
    assert any(c["effect"] == "服务商停派" and c["kind"] == "营业执照" for c in creds)
    r = client.post(f"/api/onboard/providers/{trial['id']}/pause", json={"note": "x"}, headers=tester)
    assert r.status_code == 403
    r = client.post(f"/api/onboard/providers/{trial['id']}/advance", json={}, headers=operator)
    assert r.status_code == 400 and "试运营" in r.json()["detail"]
    with SessionLocal() as db:
        assert db.scalar(select(Credential.id).where(Credential.result == "manual"))


def test_tick_backfills_missed_reminders_in_order():
    """很久没打开：已过期的证照也要先补 30 天、7 天提醒，再记过期"""
    from app.models import BizEvent

    with SessionLocal() as db:
        now = utcnow()
        c = _cert(_prov(db, "家电医生"), "营业执照")
        c.expire_on, c.notified = cn_date(now) - timedelta(days=5), ""
        assert onboard.tick(db, now) == 3
        evs = db.scalars(
            select(BizEvent).where(BizEvent.kind == "cred", BizEvent.ref_id == c.id, BizEvent.actor == "系统")
        )
        acts = [e.action for e in sorted(evs, key=lambda e: e.at)]
        assert acts == ["到期前 30 天提醒", "到期前 7 天提醒", "证照过期"]
        assert "营业执照已过期" in qualify.dispatch_block(c.provider, now)
        db.rollback()
