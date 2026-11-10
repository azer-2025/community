"""客服投诉统一受理：登记、并单催办、分派到各处理方、结果同步、超时升级、回访办结。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import care, fulfil
from app.db import SessionLocal
from app.models import Community, ServiceOrder, Ticket
from app.timeutil import utcnow


def _comm(db, name="澍园小区"):
    return db.scalar(select(Community).where(Community.name == name))


def _reg(db, at, **kw):
    args = {
        "channel": "phone",
        "type_": "其他",
        "community_id": _comm(db).id,
        "resident": "测试居民",
        "phone": "13900000001",
        "content": "测试投诉",
        "actor": "测试",
        "at": at,
    }
    return care.register(db, **{**args, **kw})


def _closed_order(db):
    rows = db.scalars(select(ServiceOrder).where(ServiceOrder.status == "closed").order_by(ServiceOrder.id.desc()))
    return next(o for o in rows if not any(c.status != "closed" for c in _complaints(db, o)))


def _complaints(db, o):
    from app.models import Complaint

    return db.scalars(select(Complaint).where(Complaint.order_id == o.id)).all()


def test_provider_route_syncs_back_then_visit_closes():
    with SessionLocal() as db:
        now = utcnow()
        o = _closed_order(db)
        t, merged = _reg(db, now, type_="服务质量", community_id=o.community_id, order_id=o.id, content="师傅态度差")
        assert not merged and t.status == "new"
        care.contact(db, t, "核实了", "测试", now)
        care.route(db, t, "provider", "测试", now)
        c = care.complaint_of(t)
        assert t.status == "doing" and c.status == "open" and c.ticket_id == t.id
        with pytest.raises(fulfil.FlowError, match="自动同步"):
            care.finish_self(db, t, "x", "测试", now)
        # 服务商投诉那边判责、整改结案 → 工单自动进待回访，处理结果带过来
        later = now + timedelta(hours=5)
        fulfil.judge(db, c, "provider", 50, "核实属实", "测试", later)
        fulfil.close_complaint(db, c, "已整改", "测试", later + timedelta(hours=1))
        care.tick(db, later)  # 还没结案的时刻
        assert t.status == "doing"
        care.tick(db, later + timedelta(hours=2))
        assert t.status == "visit" and "服务商责任" in t.result and "¥50" in t.result
        assert t.done_at == later + timedelta(hours=1)
        care.visit(db, t, True, 4, "", "测试", later + timedelta(hours=3))
        assert t.status == "closed" and t.close_kind == "satisfied" and t.score == 4
        db.rollback()


def test_same_matter_merges_as_urge_and_raises_priority():
    with SessionLocal() as db:
        now = utcnow()
        t, _ = _reg(db, now, phone="13900000002", type_="物业问题", content="车库灯坏了")
        assert t.priority == "normal"
        t2, merged = _reg(db, now + timedelta(hours=2), phone="13900000002", type_="物业问题", content="还没修")
        assert merged and t2 is t and t.urges == 1 and t.priority == "normal"
        _reg(db, now + timedelta(hours=3), phone="13900000002", type_="物业问题", content="第三次")
        assert t.urges == 2 and t.priority == "high"
        assert t.due_at == t.created_at + timedelta(hours=48)
        # 72 小时以后再来电是新的一件事
        t3, merged = _reg(db, now + timedelta(hours=80), phone="13900000002", type_="物业问题")
        assert not merged and t3 is not t
        db.rollback()


def test_priority_rules_and_privacy_only_self():
    with SessionLocal() as db:
        now = utcnow()
        t, _ = _reg(db, now, content="老人在楼道摔了一跤")
        assert t.priority == "urgent" and t.respond_due == now + timedelta(minutes=30)
        g, _ = _reg(db, now, channel="gov", phone="13900000003", type_="物业问题", content="楼道堆物")
        assert g.priority == "high"
        p, _ = _reg(db, now, phone="13900000004", type_="隐私安全", content="信息泄露")
        assert p.priority == "urgent" and p.escalated
        with pytest.raises(fulfil.FlowError, match="隐私"):
            care.route(db, p, "provider", "测试", now)
        with pytest.raises(fulfil.FlowError, match="服务单"):
            care.route(db, t, "provider", "测试", now)  # 转服务商要关联服务单
        care.route(db, g, "property", "测试", now)
        care.sim_reply(db, g, "已清理", now)
        with pytest.raises(fulfil.FlowError, match="12345"):
            care.visit(db, g, True, 5, "", "测试", now)  # 12345 的要写回复
        db.rollback()


def test_timeouts_escalate_at_the_due_time_and_need_admin_to_close():
    with SessionLocal() as db:
        now = utcnow()
        t, _ = _reg(db, now, phone="13900000005", type_="设备故障", content="音箱连不上网")
        care.tick(db, now + timedelta(hours=5))  # 4 小时没联系居民
        assert t.escalated and "没联系居民" in t.escalate_reason
        assert care.flags(t, now + timedelta(hours=5))["respond_late"]
        care.route(db, t, "device", "测试", now + timedelta(hours=5))
        care.sim_reply(db, t, "已重新配网", now + timedelta(hours=6))
        with pytest.raises(fulfil.FlowError, match="主管"):
            care.visit(db, t, True, 5, "", "运营", now + timedelta(hours=7))
        care.visit(db, t, True, 5, "", "主管", now + timedelta(hours=7), admin=True)
        assert t.status == "closed" and t.responded_at  # 回访接通也算联系上了
        # 处理时限：在那边处理完之前就过了时限 → 升级时间记在时限那一刻
        t2, _ = _reg(db, now, phone="13900000006", type_="物业问题", content="灯坏了")
        care.contact(db, t2, "已联系", "测试", now)
        care.route(db, t2, "property", "测试", now)
        care.tick(db, now + timedelta(hours=100))
        assert t2.escalated and "处理时限" in t2.escalate_reason
        db.rollback()


def test_unsatisfied_reopens_to_handler_and_second_time_escalates():
    with SessionLocal() as db:
        now = utcnow()
        o = _closed_order(db)
        t, _ = _reg(db, now, type_="收费争议", community_id=o.community_id, order_id=o.id, content="多收钱")
        care.contact(db, t, "已联系", "测试", now)
        care.route(db, t, "provider", "测试", now)
        for k in (1, 2):
            c = care.complaint_of(t)
            w = now + timedelta(hours=10 * k)
            fulfil.judge(db, c, "provider", 0, "核实", "测试", w)
            fulfil.close_complaint(db, c, "整改", "测试", w)
            care.tick(db, w + timedelta(minutes=1))
            with pytest.raises(fulfil.FlowError, match="怎么说"):
                care.visit(db, t, True, 2, "", "测试", w + timedelta(hours=1))
            care.visit(db, t, True, 2, "还是不满意", "测试", w + timedelta(hours=1))
            assert t.status == "doing" and t.reopens == k
            assert len(t.complaints) == k + 1 and care.complaint_of(t).status == "open"
        assert t.escalated and "退回 2 次" in t.escalate_reason
        db.rollback()


def test_ai_route_creates_feedback_and_unreachable_visit_closes():
    with SessionLocal() as db:
        now = utcnow()
        t, _ = _reg(db, now, phone="13900000007", type_="AI 回答问题", content="AI 答错了")
        care.route(db, t, "ai", "测试", now, tag="outdated")
        f = t.feedback
        assert f.source == "care" and f.status == "pending" and t.no in f.content
        f.status, f.resolution, f.solution, f.updated_at = "fixed", "kb", "知识库已更新", now + timedelta(hours=2)
        care.tick(db, now + timedelta(hours=3))
        assert t.status == "visit" and "知识库已更新" in t.result
        for i in range(3):
            r = care.visit(db, t, False, None, "没人接", "测试", now + timedelta(hours=4 + i))
        assert r == "closed" and t.close_kind == "unreachable"
        db.rollback()


def test_bad_rating_creates_ticket_automatically_and_api(client, operator, admin, tester):
    with SessionLocal() as db:
        auto = db.scalars(select(Ticket).where(Ticket.handler == "系统")).all()
        assert auto and all(t.complaints and t.target == "provider" for t in auto)
    r = client.get("/api/care/tickets", headers=operator).json()
    assert r["rows"] and r["stats"]["total"]
    tid = r["rows"][0]["id"]
    d = client.get(f"/api/care/tickets/{tid}", headers=operator).json()
    assert d["events"]
    assert client.get("/api/care/tickets", headers=tester).status_code == 403  # 测试账号没有用户运营
    body = {
        "channel": "app",
        "type": "其他",
        "community_id": 1,
        "resident": "接口",
        "phone": "13900000008",
        "content": "x",
    }
    r = client.post("/api/care/tickets", json=body, headers=operator).json()
    assert r["no"].startswith("TS-") and not r["merged"]
    assert client.post("/api/care/tickets", json=body, headers=operator).json()["merged"]
    r = client.post(f"/api/care/tickets/{r['id']}/route", json={"target": "nowhere"}, headers=operator)
    assert r.status_code == 400
    s = client.get("/api/finance/summary", headers=admin).json()
    assert s["care"]["open"] >= 1
