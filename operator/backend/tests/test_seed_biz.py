"""验证运营端演示数据跨账期从空库初始化。"""

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app import seed, seed_biz, seed_pricing
from app.db import Base
from app.fulfil import period_range
from app.models import BizEvent, PriceChange, PriceItem, ProfitBill, SlaResult
from app.timeutil import cn_at


@pytest.fixture
def demo_db():
    engine = create_engine("sqlite://")
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            yield db
    finally:
        engine.dispose()


@pytest.mark.parametrize(("hour", "reminded"), [(10, True), (22, False)])
def test_month_start_demo_seed(demo_db, monkeypatch, hour, reminded):
    now = cn_at(2026, 12, 1, hour)
    monkeypatch.setattr(seed, "utcnow", lambda: now)
    monkeypatch.setattr(seed_biz, "utcnow", lambda: now)
    seed.seed_if_empty(demo_db)
    seed_biz.seed_biz_if_empty(demo_db)
    period = "2026-11"
    _, period_end = period_range(period)
    first_sla = demo_db.scalar(select(func.min(SlaResult.computed_at)).where(SlaResult.period == period))
    assert first_sla is not None and period_end <= first_sla <= now
    assert demo_db.scalar(select(ProfitBill.id).where(ProfitBill.period == period, ProfitBill.kind == "asset").limit(1))
    reminder = demo_db.scalar(
        select(BizEvent.id).where(
            BizEvent.kind == "account",
            BizEvent.action == "再次提醒客户",
            BizEvent.at == now - timedelta(hours=20),
        )
    )
    assert (reminder is not None) == reminded


def test_late_month_plan_changes_follow_notice_period(demo_db, monkeypatch):
    now = cn_at(2026, 12, 24, 22)
    monkeypatch.setattr(seed, "utcnow", lambda: now)
    seed.seed_if_empty(demo_db)
    seed_pricing.seed_prices(demo_db)
    seed_pricing.seed_quota(demo_db, now)
    plans = demo_db.execute(
        select(PriceItem.code, PriceChange.planned_on).join(PriceItem).where(PriceItem.kind == "plan")
    )
    assert dict(plans.all()) == {"basic": date(2027, 2, 1), "trial": date(2027, 2, 1)}
