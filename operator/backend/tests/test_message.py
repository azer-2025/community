"""消息触达：圈人、敏感词、审核权限、排期、发送那一刻的频控、改发、回执模拟、系统消息收录。"""

import itertools
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app import growth, message
from app.db import SessionLocal
from app.fulfil import FlowError
from app.models import Community, Coupon, MsgPref, MsgSend, MsgTask, Promo, Resident
from app.timeutil import cn_day_start, cn_today, utcnow

_seq = itertools.count()


def _day(k: int, hour: float = 10):
    """今天往后第 k 天北京时间几点（离演示数据里的消息足够远，近 7 天没有发过东西）"""
    return cn_day_start(cn_today() + timedelta(days=k)) + timedelta(hours=hour)


def _f(at, **kw) -> dict:
    f = {
        "title": "测试消息",
        "kind": "notice",
        "channel": "app",
        "audience": "bound",
        "audience_category": "",
        "community_id": None,
        "building": None,
        "content": f"测试内容 {next(_seq)}",
        "send_at": at,
    }
    return f | kw


def _send(db, at, **kw) -> MsgTask:
    """建一个任务直接到排期时间发出去（跳过审核，测频控用）"""
    t = message.create(db, _f(at, **kw), "李运营", at - timedelta(days=1))
    t.status = "scheduled"
    message.start(db, t)
    db.flush()
    message.dispatch(db, t.last_plan_at)
    return t


def _sends(db, t) -> list[MsgSend]:
    return list(db.scalars(select(MsgSend).where(MsgSend.task_id == t.id).order_by(MsgSend.plan_at, MsgSend.id)))


def _building(db) -> tuple[int, int, list[Resident]]:
    """找一栋已绑房住户最多的楼"""
    best: dict[tuple[int, int], list[Resident]] = {}
    for r in db.scalars(select(Resident).where(Resident.bound_at.is_not(None), Resident.suspect == "")):
        b = message.building_of(r.house)
        if b:
            best.setdefault((r.community_id, b), []).append(r)
    (cid, b), rs = max(best.items(), key=lambda x: len(x[1]))
    return cid, b, rs


def test_audience_building_and_elder_are_real():
    with SessionLocal() as db:
        cid, b, rs = _building(db)
        at = _day(10)
        got = message.audience(db, "building", at, cid, b)
        assert {r.id for r in got} == {r.id for r in rs}
        elder = message.audience(db, "elder", at)
        assert elder and all(growth.age(r, cn_today() + timedelta(days=10)) >= 75 for r in elder)
        # 以后才注册的不算：按那一刻圈人
        early = message.audience(db, "all", _day(-60))
        assert len(early) < len(message.audience(db, "all", at))


def test_sensitive_words_block_submit_and_ad_words_warn():
    with SessionLocal() as db:
        t = message.create(db, _f(_day(10), content="对拆迁补偿款有意见的居民请来社区"), "李运营", utcnow())
        with pytest.raises(FlowError, match="敏感词"):
            message.submit(db, t, "李运营", utcnow())
        t2 = message.create(db, _f(_day(10), kind="marketing", content="全网最低价保洁"), "李运营", utcnow())
        message.submit(db, t2, "李运营", utcnow())
        assert t2.status == "review" and t2.check["warn"] and not t2.check["block"]
        db.rollback()


def test_marketing_needs_admin_and_warning_needs_reason():
    with SessionLocal() as db:
        now = utcnow()
        t = message.create(db, _f(_day(10), kind="marketing", content="全网最低价保洁"), "李运营", now)
        message.submit(db, t, "李运营", now)
        with pytest.raises(FlowError, match="管理员"):
            message.decide(db, t, True, "可以", "王晓", "operator", now)
        with pytest.raises(FlowError, match="理由"):
            message.decide(db, t, True, "", "陈静", "admin", now)
        message.decide(db, t, True, "老客户价确实是近 90 天最低，可以发", "陈静", "admin", now)
        assert t.status == "scheduled"
        db.rollback()


def test_notice_cannot_review_own_and_reject_back_to_draft():
    with SessionLocal() as db:
        now = utcnow()
        t = message.create(db, _f(_day(10)), "李运营", now)
        message.submit(db, t, "李运营", now)
        with pytest.raises(FlowError, match="自己"):
            message.decide(db, t, True, "", "李运营", "operator", now)
        with pytest.raises(FlowError, match="意见"):
            message.decide(db, t, False, "", "王晓", "operator", now)
        message.decide(db, t, False, "时间改到周末", "王晓", "operator", now)
        assert t.status == "draft" and t.opinion == "时间改到周末"
        db.rollback()


def test_schedule_rules_night_and_lead_time():
    with SessionLocal() as db:
        now = utcnow()
        with pytest.raises(FlowError, match="夜间"):
            message.create(db, _f(_day(10, 23)), "李运营", now)
        message.create(db, _f(_day(10, 23), kind="urgent"), "李运营", now)  # 紧急通知可以
        t = message.create(db, _f(now + timedelta(minutes=10)), "李运营", now)
        with pytest.raises(FlowError, match="30 分钟"):
            message.submit(db, t, "李运营", now)
        db.rollback()


def test_withdraw_only_before_send_and_tick_starts_on_time():
    with SessionLocal() as db:
        now = utcnow()
        t = message.create(db, _f(_day(10)), "李运营", now)
        message.submit(db, t, "李运营", now)
        message.decide(db, t, True, "", "王晓", "operator", now)
        message.withdraw(db, t, "通知内容要改", "李运营", now)
        assert t.status == "draft"
        message.submit(db, t, "李运营", now)
        message.decide(db, t, True, "", "王晓", "operator", now)
        with pytest.raises(FlowError, match="撤不回来"):
            message.withdraw(db, t, "晚了", "李运营", t.send_at)
        message.tick(db, t.send_at + timedelta(hours=1))
        assert t.status == "sending" and t.started_at == t.send_at
        message.tick(db, t.last_plan_at + timedelta(hours=25))
        assert t.status == "done"
        db.rollback()


def test_daily_cap_blocks_fourth_but_not_urgent():
    with SessionLocal() as db:
        cid, b, rs = _building(db)
        kw = {"audience": "building", "community_id": cid, "building": b}
        for h in (9, 11, 13):
            t = _send(db, _day(10, h), **kw)
            assert all(s.status == "sent" for s in _sends(db, t))
        fourth = _send(db, _day(10, 15), **kw)
        assert {s.block for s in _sends(db, fourth)} == {"daily"}
        urgent = _send(db, _day(10, 16), kind="urgent", **kw)
        assert all(s.status == "sent" for s in _sends(db, urgent))
        nextday = _send(db, _day(11, 9), **kw)  # 第二天重新算
        assert all(s.status == "sent" for s in _sends(db, nextday))
        db.rollback()


def test_weekly_marketing_cap_and_unsub():
    with SessionLocal() as db:
        cid, b, rs = _building(db)
        kw = {"audience": "building", "community_id": cid, "building": b, "kind": "marketing"}
        off = rs[0]
        message.set_pref(db, off, False, "客服登记：来电", _day(9))
        a = _send(db, _day(10), **kw)
        assert next(s for s in _sends(db, a) if s.resident_id == off.id).block == "unsub"
        _send(db, _day(12), **kw)
        third = _send(db, _day(15), **kw)  # 近 7 天已经 2 条营销
        gone = message.unsubscribed(db, _day(15))  # 前两条里也可能有人回 TD 退订了（模拟）
        assert off.id in gone
        assert {s.block for s in _sends(db, third) if s.resident_id not in gone} == {"weekly"}
        assert {s.block for s in _sends(db, third) if s.resident_id in gone} == {"unsub"}
        later = _send(db, _day(17, 12), **kw)  # 第一条已经出了 7 天窗口
        assert any(s.status == "sent" for s in _sends(db, later))
        # 通知类不看退订
        n = _send(db, _day(18), audience="building", community_id=cid, building=b)
        assert next(s for s in _sends(db, n) if s.resident_id == off.id).status == "sent"
        db.rollback()


def test_same_content_not_resent_within_7_days():
    with SessionLocal() as db:
        cid, b, _ = _building(db)
        kw = {"audience": "building", "community_id": cid, "building": b, "content": "楼道清理，请搬走杂物"}
        _send(db, _day(10), **kw)
        again = _send(db, _day(13), **kw)
        assert {s.block for s in _sends(db, again)} == {"dup"}
        after = _send(db, _day(18), **kw)
        assert all(s.status == "sent" for s in _sends(db, after))
        db.rollback()


def test_sending_spills_into_night_is_blocked_at_that_moment():
    with SessionLocal() as db:
        t = _send(db, _day(10, 21 + 55 / 60), channel="sms", audience="all")  # 3000 多人按每分钟 200 条发
        ss = _sends(db, t)
        before = [s for s in ss if s.plan_at < _day(10, 22)]
        after = [s for s in ss if s.plan_at >= _day(10, 22)]
        assert before and after
        assert all(s.status == "sent" for s in before)
        assert {s.block for s in after} == {"night"}
        db.rollback()


def test_elder_voice_and_app_fallback_to_sms():
    with SessionLocal() as db:
        t = _send(db, _day(10), channel="app", audience="all")
        on = cn_today() + timedelta(days=10)
        for s in _sends(db, t):
            r = s.resident
            if (growth.age(r, on) or 0) >= 75:
                assert s.channel == "voice"
            elif not r.first_use_at:
                assert s.channel == "sms" and s.cost > 0
            else:
                assert s.channel == "app" and s.cost == 0
        db.rollback()


def test_real_resident_never_gets_simulated_open_or_unsub():
    with SessionLocal() as db:
        c = db.scalar(select(Community).where(Community.active).order_by(Community.id))
        real = growth.link_hub(db, c, 990001, "居民端测试", "138****0001", "1 栋 1 单元 101", 1980, utcnow())
        for k in range(12):  # 连发 12 次营销（每次隔 8 天，不触发频控）
            t = _send(db, _day(10 + 8 * k), kind="marketing", community_id=c.id)
            ss = _sends(db, t)
            mine = next(s for s in ss if s.resident_id == real.id)
            assert mine.status == "sent" and mine.result in ("delivered", "failed")
            assert mine.opened_at is None and mine.unsub_at is None
        assert any(s.opened_at for s in ss)  # 模拟居民照常模拟打开
        assert not db.scalar(select(MsgPref).where(MsgPref.resident_id == real.id))
        db.rollback()


def test_agent_greeting_delivered_by_real_open_days():
    with SessionLocal() as db:
        cid, b, rs = _building(db)
        t = _send(db, _day(-20), channel="agent", audience="building", community_id=cid, building=b)
        d0 = growth.dnum(cn_today() - timedelta(days=20))
        message.resolve_agent(db, utcnow())
        for s in _sends(db, t):
            opened = any(d0 <= x <= d0 + 2 for x in s.resident.active)
            assert s.result == ("delivered" if opened else "failed")
        db.rollback()


def test_system_promo_push_recorded_without_touching_coupons():
    with SessionLocal() as db:
        p = db.scalar(select(Promo).where(Promo.issued_at.is_not(None)).order_by(Promo.id))
        coupons = db.scalar(select(func.count(Coupon.id)).where(Coupon.promo_id == p.id))
        t = db.scalar(select(MsgTask).where(MsgTask.source == "promo", MsgTask.source_ref == str(p.id)))
        assert t and t.kind == "marketing" and t.send_at == p.issued_at and t.status == "done"
        assert message.audience_name(t) == "领到这场券的居民"  # 系统消息按业务定的人发，不显示成受众条件
        ss = _sends(db, t)
        assert len(ss) == coupons  # 每张券对应一条推送；被频控拦下的人券照样在账户里
        assert {r.source for r in db.scalars(select(MsgTask).where(MsgTask.source != "manual"))} >= {
            "promo",
            "nps",
            "renew",
        }


def test_message_api(client, operator, admin, tester):
    o = client.get("/api/messages/options", headers=operator).json()
    assert o["daily_max"] == 3 and "unsub" in o["checks"]
    rows = client.get("/api/messages/tasks", headers=operator).json()
    assert {r["status"] for r in rows} >= {"draft", "review", "scheduled", "sending", "done"}
    done = next(r for r in rows if r["status"] == "done" and r["source"] == "manual" and r["channel"] == "sms")
    assert done["stats"]["sent"] and done["stats"]["delivered"] <= done["stats"]["sent"]
    ov = client.get("/api/messages/overview", headers=operator).json()
    assert ov["reach"] > 0 and sum(ov["blocked"].values()) > 0
    send_at = (_day(10)).isoformat() + "Z"
    body = {"title": "接口测试", "kind": "notice", "channel": "sms", "audience": "bound", "content": "接口测试内容"}
    r = client.post("/api/messages/tasks", json={**body, "send_at": send_at}, headers=tester)
    assert r.status_code == 403
    r = client.post("/api/messages/tasks", json={**body, "send_at": send_at}, headers=operator)
    assert r.status_code == 200
    tid = r.json()["id"]
    assert client.post(f"/api/messages/tasks/{tid}/submit", json={}, headers=operator).json()["status"] == "review"
    r = client.post(f"/api/messages/tasks/{tid}/decide", json={"ok": True}, headers=operator)
    assert r.status_code == 400 and "自己" in r.json()["detail"]
    assert client.post(f"/api/messages/tasks/{tid}/decide", json={"ok": True}, headers=admin).json()["ok"]
    d = client.get(f"/api/messages/tasks/{tid}", headers=operator).json()
    assert d["status"] == "scheduled" and d["text"].startswith("【汉阳澍社区】") and d["events"]
    est = client.post("/api/messages/estimate", json={**body, "send_at": send_at}, headers=operator).json()
    assert est["audience"] > 0 and est["segments"] == 1
