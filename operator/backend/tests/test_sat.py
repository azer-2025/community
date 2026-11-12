"""满意度与回访：哪些评价算、低分生成回访、回访转客服工单、工单办结回访跟着关。"""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app import care, fulfil, sat
from app.db import SessionLocal
from app.fulfil import FlowError
from app.models import Revisit, ServiceOrder, Survey
from app.timeutil import utcnow


def _checked_order(db):
    """一张待评价的单（在途单里有一张停在待评价）"""
    return db.scalar(select(ServiceOrder).where(ServiceOrder.status == "checked"))


def _rate(db, stars, comment="", actor="居民（模拟）"):
    o = _checked_order(db)
    assert o
    fulfil.rate(db, o, stars, comment, utcnow(), actor=actor)
    return db.scalar(select(Survey).where(Survey.source == "order", Survey.ref_id == o.id))


def test_default_good_rating_not_counted():
    with SessionLocal() as db:
        assert _rate(db, 5, actor="系统") is None
        db.rollback()


def test_low_score_opens_revisit_and_classifies_reason():
    with SessionLocal() as db:
        s = _rate(db, 3, "师傅来晚了，也没提前说")
        assert s.reason == "上门不准时" and s.line
        v = db.scalar(select(Revisit).where(Revisit.survey_id == s.id))
        assert v and v.status == "new" and v.due_at == s.answered_at + timedelta(hours=24)
        db.rollback()


def test_bad_rating_revisit_hangs_on_complaint_ticket():
    with SessionLocal() as db:
        s = _rate(db, 1, "修完第二天又坏了")
        v = db.scalar(select(Revisit).where(Revisit.survey_id == s.id))
        assert v.status == "ticket" and v.ticket_id  # ≤2 星已自动转客服投诉，回访直接挂那张工单
        db.rollback()


def test_call_valid_creates_revisit_ticket_and_closes_with_it():
    with SessionLocal() as db:
        now = utcnow()
        s = _rate(db, 3, "价格不透明，多收了材料费")
        v = db.scalar(select(Revisit).where(Revisit.survey_id == s.id))
        with pytest.raises(FlowError, match="怎么说"):
            sat.call(db, v, True, "valid", "", "测试", now)
        sat.call(db, v, True, "valid", "居民说材料费没提前告知", "测试", now)
        t = v.ticket
        assert v.status == "ticket" and t.channel == "revisit" and t.type == "服务质量"
        # 工单办结 → 回访自动关闭
        care.route(db, t, "self", "测试", now)
        care.finish_self(db, t, "已退还材料费", "测试", now + timedelta(hours=1))
        care.visit(db, t, True, 5, "", "测试", now + timedelta(hours=2))
        sat.tick(db, now + timedelta(hours=3))
        assert v.status == "closed" and v.outcome == "ticket_done"
        db.rollback()


def test_unreachable_three_times_closes():
    with SessionLocal() as db:
        now = utcnow()
        s = _rate(db, 2 + 1, "")
        v = db.scalar(select(Revisit).where(Revisit.survey_id == s.id))
        for k in range(3):
            sat.call(db, v, False, "", "没人接", "测试", now + timedelta(hours=k))
        assert v.status == "closed" and v.outcome == "unreachable"
        with pytest.raises(FlowError):
            sat.call(db, v, False, "", "", "测试", now)
        db.rollback()


def test_revisit_channel_only_by_system():
    with SessionLocal() as db:
        o = db.scalar(select(ServiceOrder).where(ServiceOrder.status == "closed"))
        with pytest.raises(FlowError, match="来源不对"):
            care.register(
                db,
                channel="revisit",
                type_="服务质量",
                community_id=o.community_id,
                resident="x",
                phone="1",
                content="x",
                actor="测试",
                at=utcnow(),
            )
        db.rollback()


def test_sat_api(client, operator):
    ov = client.get("/api/sat/overview", headers=operator).json()
    assert ov["lines"]["home"]["count"] > 0 and ov["nps"]["answered"] > 0 and len(ov["weeks"]) == 8
    with SessionLocal() as db:  # 自己造一条刚生成的回访：演示数据里有没有「没打的」看当时几点，不能指望
        s = _rate(db, 3, "师傅来晚了半小时")  # 3 星：只生成回访；2 星及以下会直接挂到差评工单上
        fresh = db.scalar(select(Revisit).where(Revisit.survey_id == s.id)).id
        db.commit()
    rows = client.get("/api/sat/revisits", headers=operator).json()
    assert any(r["outcome"] == "ticket_done" for r in rows)  # 演示数据里回访转的工单办结后回访跟着关
    new = next(r for r in rows if r["id"] == fresh)
    assert new["status"] == "new"
    r = client.post(
        f"/api/sat/revisits/{new['id']}/call",
        json={"reached": True, "outcome": "explained", "result": "解释清楚了"},
        headers=operator,
    )
    assert r.status_code == 200 and r.json()["status"] == "closed"
