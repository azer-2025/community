"""派单履约、分润与结算的流程规则。"""

from datetime import timedelta

from sqlalchemy import select

from app import fulfil, money
from app.db import SessionLocal
from app.models import Community, Complaint, ProfitBill, Provider, Settlement, SlaResult
from app.timeutil import utcnow


def _comm(db, name):
    return db.scalar(select(Community).where(Community.name == name))


def _prov(db, code):
    return db.scalar(select(Provider).where(Provider.code == code))


def test_auto_dispatch_picks_best_and_reject_redispatches():
    with SessionLocal() as db:
        now = utcnow()
        o = fulfil.create_order(db, _comm(db, "江景苑").id, "空调清洗", "测试", "", "assign", now)
        # 派之前的排名（派出去后这单会算进那家的在手单，分数会变）
        cands = [c for c in fulfil.candidates(db, o, now) if c["score"] is not None]
        assert fulfil.auto_dispatch(db, o, now) and o.status == "dispatched"
        first = o.provider
        assert first.id == cands[0]["id"]  # 派给得分最高的
        fulfil.reject(db, o, "排不开", now)
        assert first.id in o.excluded
        assert o.status == "dispatched" and o.provider_id != first.id  # 自动改派给下一家
        db.rollback()


def test_accept_timeout_redispatch_then_manual():
    with SessionLocal() as db:
        t = utcnow() - timedelta(hours=2)
        o = fulfil.create_order(db, _comm(db, "江景苑").id, "空调清洗", "测试", "", "auto", t)
        for _ in range(3):
            fulfil.tick(db, o.deadline_at + timedelta(minutes=1))
        # 两家都超时，自动派单次数用完 → 转人工
        assert o.status == "created" and o.need_manual and len(o.excluded) == 2
        # 人工可以在协调后指派拒过的；暂停的不能派
        fulfil.assign(db, o, o.excluded[0], "测试", utcnow())
        assert o.status == "dispatched"
        db.rollback()


def test_suspended_provider_cannot_be_assigned():
    with SessionLocal() as db:
        now = utcnow()
        o = fulfil.create_order(db, _comm(db, "梧桐里").id, "代买药品", "测试", "", "auto", now)
        assert o.status == "created" and o.need_manual  # 跑腿只有一家且暂停
        try:
            fulfil.assign(db, o, _prov(db, "p8").id, "测试", now)
            raise AssertionError("暂停的服务商不该能派")
        except fulfil.FlowError as e:
            assert "暂停" in str(e)
        db.rollback()


def test_auto_check_and_default_rating_after_deadline():
    with SessionLocal() as db:
        t = utcnow() - timedelta(days=6)
        o = fulfil.create_order(db, _comm(db, "澍园小区").id, "马桶疏通", "测试", "", "auto", t, 60)
        fulfil.accept(db, o, t + timedelta(minutes=3))
        fulfil.arrive(db, o, o.appointment_at + timedelta(minutes=20))
        assert o.late_arrival
        fulfil.finish(db, o, o.arrived_at + timedelta(minutes=40))
        fulfil.tick(db)
        assert o.status == "closed" and o.rating == 5  # 48h 自动验收 + 72h 默认好评
        db.rollback()


def test_bad_rating_opens_complaint_and_judge_rules():
    with SessionLocal() as db:
        t = utcnow() - timedelta(hours=5)
        o = fulfil.create_order(db, _comm(db, "澍园小区").id, "马桶疏通", "测试", "", "auto", t, 60)
        fulfil.accept(db, o, t + timedelta(minutes=3))
        fulfil.arrive(db, o, o.appointment_at)
        fulfil.finish(db, o, o.arrived_at + timedelta(minutes=40))
        fulfil.check(db, o, True, "", o.finished_at + timedelta(minutes=5))
        c = fulfil.rate(db, o, 1, "没修好", o.finished_at + timedelta(minutes=10))
        assert c and c.source == "bad_rating"
        for bad in [("resident", 50), ("provider", o.amount * 4)]:
            try:
                fulfil.judge(db, c, bad[0], bad[1], "依据", "测试", utcnow())
                raise AssertionError("不该通过")
            except fulfil.FlowError:
                pass
        fulfil.judge(db, c, "provider", 50, "属实", "测试", utcnow())
        assert c.status == "rectify"
        db.rollback()


def test_bill_rules_and_settlement_chain(client, admin, operator):
    period = client.get("/api/finance/options", headers=admin).json()["last"]
    cur = client.get("/api/finance/options", headers=admin).json()["current"]
    # 当月没结束不能算
    r = client.post("/api/finance/bills/generate", json={"period": cur}, headers=operator)
    assert r.status_code == 400
    bills = client.get(f"/api/finance/bills?period={period}", headers=admin).json()["rows"]
    b = next(x for x in bills if x["status"] == "calc" and x["amount"] > 0 and x["kind"] == "property")
    assert client.post(f"/api/finance/bills/{b['id']}/send", json={}, headers=operator).status_code == 200
    assert client.post(f"/api/finance/bills/{b['id']}/confirm", json={}, headers=operator).status_code == 200
    d = client.get(f"/api/finance/bills/{b['id']}", headers=admin).json()
    s = d["settlement"]
    assert d["status"] == "settling" and s and s["system_amount"] == b["amount"]
    sid = s["id"]
    client.post(f"/api/finance/settlements/{sid}/recon", json={}, headers=operator)
    client.post(f"/api/finance/settlements/{sid}/reconcile", json={}, headers=operator)
    # 运营不能审批，管理员可以
    assert client.post(f"/api/finance/settlements/{sid}/approve", json={}, headers=operator).status_code == 400
    assert client.post(f"/api/finance/settlements/{sid}/approve", json={}, headers=admin).status_code == 200
    # 付款金额必须和审批一致
    bad = client.post(f"/api/finance/settlements/{sid}/pay", json={"amount": 1, "ref": "X"}, headers=admin)
    assert bad.status_code == 400
    ok = client.post(f"/api/finance/settlements/{sid}/pay", json={"amount": b["amount"], "ref": "HB1"}, headers=admin)
    assert ok.status_code == 200
    assert client.get(f"/api/finance/bills/{b['id']}", headers=admin).json()["status"] == "paid"


def test_diff_resolved_by_party_adjusts_bill():
    with SessionLocal() as db:
        s = db.scalar(select(Settlement).where(Settlement.direction == "out", Settlement.status == "draft"))
        assert s and s.bill
        before = s.bill.amount
        s.party_amount = s.system_amount + 100  # 对方说少算了 100
        money.start_recon(db, s, "测试", utcnow())
        assert not money.reconcile(db, s, "测试", utcnow())
        assert s.status == "diff"
        money.resolve_diff(db, s, "party", "核实少算一单", "测试", utcnow())
        assert s.status == "approve" and abs(s.bill.amount - before - 100) < 0.01
        assert s.bill.lines[-1].kind == "adjust"
        db.rollback()


def test_compensation_goes_to_next_unlocked_bill_once():
    with SessionLocal() as db:
        # 已计入分润单的赔付不会再被扣第二次
        claimed = db.scalars(select(Complaint).where(Complaint.bill_id.is_not(None))).all()
        for c in claimed:
            lines = [ln for ln in db.get(ProfitBill, c.bill_id).lines if ln.ref == f"投诉 #{c.id}"]
            assert len(lines) == 1


def test_sla_appeal_blocked_after_bill_sent():
    with SessionLocal() as db:
        r = db.scalar(select(SlaResult).where(SlaResult.status == "confirmed", SlaResult.bill_id.is_not(None)))
        assert r
        bill = db.get(ProfitBill, r.bill_id)
        if bill.status == "calc":
            money.send_bill(db, bill, "测试", utcnow())
        try:
            fulfil.appeal_sla(db, r, "不服", utcnow())
            raise AssertionError("已发确认的不能申诉")
        except fulfil.FlowError:
            pass
        db.rollback()


def test_tester_cannot_touch_money(client, tester):
    assert client.get("/api/finance/bills?period=2026-10", headers=tester).status_code == 403
    assert client.get("/api/service/orders", headers=tester).status_code == 403


def test_order_api_rejects_wrong_step(client, operator):
    rows = client.get("/api/service/orders", headers=operator).json()
    closed = next(o for o in rows if o["status"] == "closed")
    r = client.post(f"/api/service/orders/{closed['id']}/accept", json={}, headers=operator)
    assert r.status_code == 400 and "已完成" in r.json()["detail"]
